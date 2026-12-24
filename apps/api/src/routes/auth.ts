import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/database.js';
import {
  comparePassword,
  generateOtp,
  generateSecureToken,
  getAccessTokenTtlSeconds,
  getRefreshTokenTtlSeconds,
  hashPassword,
  hashValue,
  isPasswordStrong,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/crypto.js';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  parseCookies,
  setAuthCookies,
} from '../utils/cookies.js';
import { buildOtpAuthUri, generateTotpSecret, verifyTotp } from '../utils/totp.js';
import { fail, ok } from '../utils/response.js';
import { otpProvider } from '../adapters/otp.js';
import { emailAdapter } from '../adapters/email.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import {
  authRateLimiter,
  cookieCsrfGuard,
  otpRateLimiter,
  passwordResetLimiter,
} from '../middleware/security.js';
import { createNotification, revokeUserSessions, writeAuditLog, writeAuthEvent } from '../utils/audit.js';
import { config } from '../config.js';

const router = Router();

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const OTP_TTL_SECONDS = 300;
const EMAIL_TOKEN_TTL_SECONDS = 24 * 3600;
const RESET_TOKEN_TTL_SECONDS = 30 * 60;

const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128)
  .refine(isPasswordStrong, 'Password must include uppercase, lowercase, number and special character');

const mobileSchema = z
  .string()
  .regex(/^\+?[0-9]{10,13}$/, 'Enter a valid 10-digit mobile number (optional +91)')
  .transform((m) => (m.startsWith('+') ? m : `+91${m.replace(/^0+/, '')}`));

const safeUserSelect = `
  SELECT id, role, name, email, mobile, status, avatar_url, created_at,
         email_verified_at, mobile_verified_at, mfa_enabled, password_changed_at
  FROM users WHERE id = ? AND deleted_at IS NULL
`;

function getSafeUser(userId: string) {
  const db = getDb();
  const user = db.prepare(safeUserSelect).get(userId) as any;
  if (!user) return null;

  let profile: any = null;
  if (user.role === 'owner') {
    profile = db.prepare(`SELECT * FROM owner_profiles WHERE user_id = ?`).get(user.id);
  } else if (user.role === 'tenant') {
    profile = db.prepare(`SELECT * FROM tenant_profiles WHERE user_id = ?`).get(user.id);
  }
  return {
    ...user,
    email_verified: Boolean(user.email_verified_at),
    mobile_verified: Boolean(user.mobile_verified_at),
    mfa_enabled: Boolean(user.mfa_enabled),
    kyc_status: profile?.kyc_status || null,
    profile,
  };
}

function issueSession(
  user: { id: string; role: 'owner' | 'tenant' | 'admin'; email?: string | null; name: string },
  req: any,
  res: any
) {
  const db = getDb();
  const sessionId = uuidv4();
  const familyId = uuidv4();
  const accessTtl = getAccessTokenTtlSeconds();
  const refreshTtl = getRefreshTokenTtlSeconds();
  const accessToken = signAccessToken({
    sub: user.id,
    role: user.role,
    email: user.email || null,
    name: user.name,
    sid: sessionId,
  });
  const { token: refreshToken, jti } = signRefreshToken(user.id, sessionId, familyId);
  const now = Date.now();
  db.prepare(`
    INSERT INTO refresh_tokens (
      id, user_id, token_hash, expires_at, family_id, session_id, ip_address, user_agent, access_expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    jti,
    user.id,
    hashValue(refreshToken),
    new Date(now + refreshTtl * 1000).toISOString(),
    familyId,
    sessionId,
    req.ip || null,
    String(req.headers['user-agent'] || '').slice(0, 300) || null,
    new Date(now + accessTtl * 1000).toISOString()
  );
  const csrfToken = setAuthCookies(res, accessToken, refreshToken, accessTtl, refreshTtl);
  return { accessToken, refreshToken, csrfToken, sessionId, familyId };
}

function sendEmailVerification(userId: string, email: string, name: string, req: any) {
  const db = getDb();
  const token = generateSecureToken(32);
  db.prepare(`
    INSERT INTO email_verification_tokens (id, user_id, channel, token_hash, expires_at)
    VALUES (?, ?, 'email', ?, ?)
  `).run(uuidv4(), userId, hashValue(token), new Date(Date.now() + EMAIL_TOKEN_TTL_SECONDS * 1000).toISOString());
  const devPath = `/api/v1/auth/email/verify?token=${encodeURIComponent(token)}`;
  const webLink = `${config.publicWebUrl}/verify-email?token=${encodeURIComponent(token)}`;
  void emailAdapter.send(
    email,
    'Verify your RentPlus email address',
    `Hello ${name}, verify your RentPlus email: ${webLink}`,
    config.sandboxAdaptersEnabled ? devPath : undefined
  );
  return { dev_verification_url: config.sandboxAdaptersEnabled ? devPath : undefined };
}

function requestMobileOtp(mobile: string, role: 'owner' | 'tenant') {
  const db = getDb();
  const otp = generateOtp();
  db.prepare(`
    INSERT INTO otp_requests (id, mobile, role, otp_hash, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    uuidv4(),
    mobile,
    role,
    hashValue(`${mobile}:${otp}`),
    new Date(Date.now() + OTP_TTL_SECONDS * 1000).toISOString()
  );
  void otpProvider.send(mobile, `Your RentPlus verification OTP is ${otp}. Valid for 5 minutes.`, otp);
  return otp;
}

async function registerUser(role: 'tenant' | 'owner', req: any, res: any) {
  const schema = z.object({
    name: z.string().trim().min(2, 'Full name is required').max(80),
    email: z.string().trim().email('Enter a valid email address').max(160),
    mobile: mobileSchema,
    password: passwordSchema,
    consent_accepted: z.literal(true, { errorMap: () => ({ message: 'Consent to processing of your account data is required' }) }).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid registration data', parsed.error.flatten());
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const mobile = parsed.data.mobile;
  const exists = db.prepare(`SELECT id FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL`).get(email);
  if (exists) return fail(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists. Please sign in.');
  const mobileExists = db.prepare(`SELECT id FROM users WHERE mobile = ? AND deleted_at IS NULL`).get(mobile);
  if (mobileExists) return fail(res, 409, 'MOBILE_EXISTS', 'This mobile number is already registered.');

  const id = uuidv4();
  const passwordHash = await hashPassword(parsed.data.password);
  db.transaction(() => {
    db.prepare(`
      INSERT INTO users (id, role, name, email, mobile, password_hash, status, password_changed_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', datetime('now'))
    `).run(id, role, parsed.data.name, email, mobile, passwordHash);
    if (role === 'owner') {
      db.prepare(`INSERT INTO owner_profiles (user_id, ekyc_status, kyc_status) VALUES (?, 'pending', 'NOT_SUBMITTED')`).run(id);
    } else {
      db.prepare(`INSERT INTO tenant_profiles (user_id) VALUES (?)`).run(id);
    }
  })();

  if (parsed.data.consent_accepted) {
    db.prepare(`INSERT INTO consents (id, user_id, consent_type, policy_version, ip_address) VALUES (?, ?, 'account_creation', 'dpdp-2023-v1', ?)`)
      .run(uuidv4(), id, req.ip || null);
  }

  const emailInfo = sendEmailVerification(id, email, parsed.data.name, req);
  const otp = requestMobileOtp(mobile, role);
  const session = issueSession(getSafeUser(id), req, res);

  writeAuditLog({ actorId: id, actorRole: role, action: 'USER_REGISTERED', entityType: 'user', entityId: id, ipAddress: req.ip, userAgent: req.headers['user-agent'] });
  return ok(res, {
    ...session,
    user: getSafeUser(id),
    verification: {
      email_sent: true,
      mobile_otp_sent: true,
      ...emailInfo,
      ...(config.sandboxAdaptersEnabled ? { dev_otp: otp, sandbox_note: 'Sandbox mode: no real email or SMS is sent. Use dev credentials only.' } : {}),
    },
  }, 201);
}

// POST /api/v1/auth/register/tenant
router.post('/register/tenant', authRateLimiter, (req, res) => registerUser('tenant', req, res));

// POST /api/v1/auth/register/owner
router.post('/register/owner', authRateLimiter, (req, res) => registerUser('owner', req, res));

// POST /api/v1/auth/register (legacy alias; role strictly tenant|owner, never admin)
router.post('/register', authRateLimiter, async (req, res) => {
  const body = req.body || {};
  if (body.role && body.role !== 'tenant' && body.role !== 'owner') {
    return fail(res, 400, 'INVALID_ROLE', 'Public registration is only available for tenants and property owners');
  }
  return registerUser(body.role === 'owner' ? 'owner' : 'tenant', req, res);
});

async function performPasswordLogin(req: any, res: any, adminOnly: boolean) {
  const schema = z.object({
    email: z.string().trim().email('Enter a valid email address'),
    password: z.string().min(1, 'Password is required'),
    totp: z.string().regex(/^\d{6}$/).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid credentials');

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const user = db.prepare(`SELECT * FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL`).get(email) as any;

  if (!user || !user.password_hash) {
    writeAuthEvent({ action: adminOnly ? 'ADMIN_LOGIN_FAILED' : 'LOGIN_FAILED', ipAddress: req.ip, userAgent: req.headers['user-agent'], success: false });
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (adminOnly && user.role !== 'admin') {
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid admin credentials.');
  }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    return fail(res, 423, 'ACCOUNT_LOCKED', 'Too many failed login attempts. Please try again in 15 minutes.');
  }

  const match = await comparePassword(parsed.data.password, user.password_hash);
  if (!match) {
    const failures = (user.failed_login_attempts || 0) + 1;
    const locked = failures >= MAX_FAILED_LOGINS;
    db.prepare(`UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?`)
      .run(locked ? 0 : failures, locked ? new Date(Date.now() + LOCKOUT_MINUTES * 60000).toISOString() : null, user.id);
    writeAuthEvent({ userId: user.id, action: adminOnly ? 'ADMIN_LOGIN_FAILED' : 'LOGIN_FAILED', ipAddress: req.ip, userAgent: req.headers['user-agent'], success: false, details: { failures } });
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (user.status === 'suspended') {
    return fail(res, 403, 'ACCOUNT_SUSPENDED', 'Your account has been suspended by an administrator.');
  }
  if (adminOnly && user.mfa_enabled && !parsed.data.totp) {
    return fail(res, 401, 'MFA_REQUIRED', 'Admin MFA code is required for this account.');
  }
  if (adminOnly && user.mfa_enabled && (!user.mfa_secret || !verifyTotp(user.mfa_secret, parsed.data.totp!))) {
    writeAuthEvent({ userId: user.id, action: 'ADMIN_MFA_FAILED', ipAddress: req.ip, success: false });
    return fail(res, 401, 'MFA_INVALID', 'Invalid MFA code.');
  }

  db.prepare(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?`).run(user.id);
  const session = issueSession(user, req, res);
  const action = adminOnly ? 'ADMIN_LOGIN' : 'USER_LOGIN_PASSWORD';
  writeAuthLog(user, action, req);
  return ok(res, { ...session, user: getSafeUser(user.id) });
}

function writeAuthLog(user: any, action: string, req: any) {
  writeAuditLog({ actorId: user.id, actorRole: user.role, action, entityType: 'user', entityId: user.id, ipAddress: req.ip, userAgent: req.headers['user-agent'] });
  writeAuthEvent({ userId: user.id, action, ipAddress: req.ip, userAgent: req.headers['user-agent'], success: true });
}

// POST /api/v1/auth/login
router.post('/login', authRateLimiter, (req, res) => performPasswordLogin(req, res, false));

// POST /api/v1/auth/admin/login (dedicated admin login, MFA enforced when enabled)
router.post('/admin/login', authRateLimiter, (req, res) => performPasswordLogin(req, res, true));

// POST /api/v1/auth/otp/request — existing registered mobile only, never creates/admin-provisions accounts
router.post('/otp/request', otpRateLimiter, (req, res) => {
  const schema = z.object({ mobile: mobileSchema });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid mobile number');

  const db = getDb();
  const mobile = parsed.data.mobile;
  const recent = (db.prepare(`SELECT COUNT(*) as c FROM otp_requests WHERE mobile = ? AND created_at > datetime('now', '-15 minutes')`).get(mobile) as any).c;
  if (recent >= 4) return fail(res, 429, 'OTP_RATE_LIMITED', 'Too many OTP requests for this number. Please wait 15 minutes.');

  const user = db.prepare(`SELECT id, role, status FROM users WHERE mobile = ? AND deleted_at IS NULL`).get(mobile) as any;
  const otp = requestMobileOtp(mobile, user?.role === 'owner' ? 'owner' : 'tenant');
  return ok(res, {
    mobile,
    expires_in_seconds: OTP_TTL_SECONDS,
    account_exists: Boolean(user),
    ...(config.sandboxAdaptersEnabled ? { dev_otp: otp, sandbox_note: 'Sandbox SMS mode: no real SMS sent.' } : {}),
  });
});

// POST /api/v1/auth/otp/verify — verifies existing account's mobile, optional OTP sign-in
router.post('/otp/verify', authRateLimiter, (req, res) => {
  const schema = z.object({
    mobile: mobileSchema,
    otp: z.string().length(6, 'OTP must be 6 digits'),
    sign_in: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid OTP input');

  const db = getDb();
  const mobile = parsed.data.mobile;
  const record = db.prepare(`SELECT * FROM otp_requests WHERE mobile = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(mobile) as any;
  if (!record) return fail(res, 400, 'OTP_NOT_FOUND', 'No active OTP request found. Please request a new OTP.');
  if (record.attempts >= 3) return fail(res, 429, 'OTP_MAX_ATTEMPTS', 'Maximum OTP attempts exceeded. Request a new OTP.');
  if (new Date(record.expires_at).getTime() < Date.now()) return fail(res, 400, 'OTP_EXPIRED', 'OTP has expired. Please request a new one.');

  if (hashValue(`${mobile}:${parsed.data.otp}`) !== record.otp_hash) {
    db.prepare(`UPDATE otp_requests SET attempts = attempts + 1 WHERE id = ?`).run(record.id);
    return fail(res, 400, 'OTP_INVALID', `Incorrect OTP. ${2 - record.attempts} attempt(s) remaining.`);
  }
  db.prepare(`UPDATE otp_requests SET consumed_at = datetime('now') WHERE id = ?`).run(record.id);

  const user = db.prepare(`SELECT * FROM users WHERE mobile = ? AND deleted_at IS NULL`).get(mobile) as any;
  if (!user) return fail(res, 404, 'ACCOUNT_NOT_FOUND', 'No account is registered with this mobile number.');
  if (user.status === 'suspended') return fail(res, 403, 'ACCOUNT_SUSPENDED', 'Your account has been suspended.');

  db.prepare(`UPDATE users SET mobile_verified_at = COALESCE(mobile_verified_at, datetime('now')) WHERE id = ?`).run(user.id);
  createNotification(user.id, 'Mobile Number Verified', 'Your mobile number has been verified on RentPlus.', 'success');
  writeAuthLog(user, 'MOBILE_VERIFIED', req);

  if (parsed.data.sign_in) {
    const session = issueSession(user, req, res);
    writeAuthLog(user, 'USER_LOGIN_OTP', req);
    return ok(res, { mobile_verified: true, ...session, user: getSafeUser(user.id) });
  }
  return ok(res, { mobile_verified: true, user: getSafeUser(user.id) });
});

// GET /api/v1/auth/email/verify?token=...
router.get('/email/verify', (req, res) => {
  const token = String(req.query.token || '');
  if (!token) return fail(res, 400, 'TOKEN_REQUIRED', 'Verification token is required');
  return verifyEmailToken(token, req, res);
});

// POST /api/v1/auth/email/verify
router.post('/email/verify', (req, res) => {
  const token = String(req.body?.token || '');
  if (!token) return fail(res, 400, 'TOKEN_REQUIRED', 'Verification token is required');
  return verifyEmailToken(token, req, res);
});

function verifyEmailToken(token: string, req: any, res: any) {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM email_verification_tokens WHERE token_hash = ? AND consumed_at IS NULL`).get(hashValue(token)) as any;
  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    return fail(res, 400, 'TOKEN_INVALID', 'Verification link is invalid or has expired');
  }
  db.transaction(() => {
    db.prepare(`UPDATE email_verification_tokens SET consumed_at = datetime('now') WHERE id = ?`).run(row.id);
    db.prepare(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, datetime('now')) WHERE id = ?`).run(row.user_id);
  })();
  createNotification(row.user_id, 'Email Verified', 'Your RentPlus email address has been verified.', 'success');
  writeAuthLog({ id: row.user_id, role: 'tenant' }, 'EMAIL_VERIFIED', req);
  return ok(res, { email_verified: true });
}

// POST /api/v1/auth/email/resend
router.post('/email/resend', authenticate, authRateLimiter, (req, res) => {
  const user = getSafeUser(req.user!.sub) as any;
  if (!user) return fail(res, 404, 'NOT_FOUND', 'User not found');
  if (user.email_verified_at) return ok(res, { email_verified: true, message: 'Email is already verified' });
  const info = sendEmailVerification(user.id, user.email, user.name, req);
  return ok(res, { email_sent: true, ...info });
});

// POST /api/v1/auth/password/forgot — always returns generic response (anti-enumeration)
router.post('/password/forgot', passwordResetLimiter, async (req, res) => {
  const schema = z.object({ email: z.string().trim().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Enter a valid email address');
  const db = getDb();
  const user = db.prepare(`SELECT id, email, name FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL`).get(parsed.data.email.toLowerCase()) as any;
  if (user) {
    const token = generateSecureToken(32);
    db.prepare(`INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, ip_address) VALUES (?, ?, ?, ?, ?)`)
      .run(uuidv4(), user.id, hashValue(token), new Date(Date.now() + RESET_TOKEN_TTL_SECONDS * 1000).toISOString(), req.ip || null);
    const devPath = `/api/v1/auth/password/reset?token=${encodeURIComponent(token)}`;
    const webLink = `${config.publicWebUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await emailAdapter.send(user.email, 'Reset your RentPlus password', `Reset your password: ${webLink}`, config.sandboxAdaptersEnabled ? devPath : undefined);
    writeAuthEvent({ userId: user.id, action: 'PASSWORD_RESET_REQUESTED', ipAddress: req.ip, success: true });
  }
  return ok(res, { message: 'If an account exists for that email, a password reset link has been sent.' });
});

// POST /api/v1/auth/password/reset
router.post('/password/reset', passwordResetLimiter, async (req, res) => {
  const schema = z.object({ token: z.string().min(10), password: passwordSchema });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid reset request');
  const db = getDb();
  const row = db.prepare(`SELECT * FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL`).get(hashValue(parsed.data.token)) as any;
  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    return fail(res, 400, 'TOKEN_INVALID', 'Password reset link is invalid or has expired');
  }
  const passwordHash = await hashPassword(parsed.data.password);
  db.transaction(() => {
    db.prepare(`UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), failed_login_attempts = 0, locked_until = NULL WHERE id = ?`)
      .run(passwordHash, row.user_id);
    db.prepare(`UPDATE password_reset_tokens SET used_at = datetime('now') WHERE id = ?`).run(row.id);
    db.prepare(`UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).run(row.user_id);
  })();
  writeAuthEvent({ userId: row.user_id, action: 'PASSWORD_RESET_COMPLETED', ipAddress: req.ip, success: true });
  writeAuditLog({ actorId: row.user_id, actorRole: 'system', action: 'PASSWORD_RESET', entityType: 'user', entityId: row.user_id, ipAddress: req.ip });
  return ok(res, { password_reset: true, sessions_revoked: true });
});

// POST /api/v1/auth/refresh — rotating refresh tokens with reuse detection
router.post('/refresh', cookieCsrfGuard, (req, res) => {
  const cookies = parseCookies(req);
  const refreshToken = typeof req.body?.refreshToken === 'string'
    ? req.body.refreshToken
    : cookies[REFRESH_COOKIE];
  if (!refreshToken) return fail(res, 400, 'MISSING_TOKEN', 'Refresh token is required');

  try {
    const payload = verifyRefreshToken(refreshToken);
    const db = getDb();
    const tokenHash = hashValue(refreshToken);
    const stored = db.prepare(`SELECT * FROM refresh_tokens WHERE token_hash = ?`).get(tokenHash) as any;
    if (!stored) return fail(res, 401, 'INVALID_REFRESH', 'Refresh token is invalid or expired');

    if (stored.revoked_at) {
      // Reuse of a rotated/revoked refresh token => revoke entire token family.
      const family = stored.family_id;
      if (family) {
        db.prepare(`UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE family_id = ? AND revoked_at IS NULL`).run(family);
      } else {
        db.prepare(`UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).run(payload.sub);
      }
      writeAuthEvent({ userId: payload.sub, action: 'REFRESH_TOKEN_REUSE_DETECTED', ipAddress: req.ip, success: false });
      clearAuthCookies(res);
      return fail(res, 401, 'REFRESH_REUSE', 'Session compromise detected. All sessions revoked; please sign in again.');
    }
    if (new Date(stored.expires_at).getTime() < Date.now()) {
      return fail(res, 401, 'INVALID_REFRESH', 'Refresh token is expired');
    }
    const user = db.prepare(`SELECT * FROM users WHERE id = ? AND deleted_at IS NULL`).get(payload.sub) as any;
    if (!user || user.status === 'suspended' || (user.locked_until && new Date(user.locked_until).getTime() > Date.now())) {
      return fail(res, 401, 'UNAUTHORIZED', 'User not authorized');
    }

    db.prepare(`UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE id = ?`).run(stored.id);
    const session = issueSession(user, req, res);
    return ok(res, { ...session, user: getSafeUser(user.id) });
  } catch {
    return fail(res, 401, 'INVALID_REFRESH', 'Refresh token could not be verified');
  }
});

// POST /api/v1/auth/logout
router.post('/logout', cookieCsrfGuard, (req, res) => {
  const cookies = parseCookies(req);
  const refreshToken = typeof req.body?.refreshToken === 'string'
    ? req.body.refreshToken
    : cookies[REFRESH_COOKIE];
  if (refreshToken) {
    const db = getDb();
    db.prepare(`UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE token_hash = ?`).run(hashValue(refreshToken));
  }
  clearAuthCookies(res);
  return ok(res, { logged_out: true });
});

// GET /api/v1/auth/me
router.get('/me', authenticate, (req, res) => {
  const user = getSafeUser(req.user!.sub);
  if (!user) return fail(res, 404, 'NOT_FOUND', 'User not found');
  return ok(res, user);
});

// ==================== ADMIN MFA ====================
router.post('/admin/mfa/setup', authenticate, requireRole('admin'), (req, res) => {
  const db = getDb();
  const secret = generateTotpSecret();
  db.prepare(`UPDATE users SET mfa_secret = ? WHERE id = ?`).run(secret, req.user!.sub);
  return ok(res, {
    secret,
    otpauth_uri: buildOtpAuthUri(secret, req.user!.email || req.user!.name),
    note: 'Add this secret to your authenticator app, then confirm with POST /auth/admin/mfa/enable.',
  });
});

router.post('/admin/mfa/enable', authenticate, requireRole('admin'), (req, res) => {
  const totp = String(req.body?.totp || '');
  const db = getDb();
  const user = db.prepare(`SELECT mfa_secret FROM users WHERE id = ?`).get(req.user!.sub) as any;
  if (!user?.mfa_secret || !verifyTotp(user.mfa_secret, totp)) {
    return fail(res, 400, 'MFA_INVALID', 'Invalid authenticator code');
  }
  db.prepare(`UPDATE users SET mfa_enabled = 1 WHERE id = ?`).run(req.user!.sub);
  writeAuditLog({ actorId: req.user!.sub, actorRole: 'admin', action: 'ADMIN_MFA_ENABLED', entityType: 'user', entityId: req.user!.sub, ipAddress: req.ip });
  return ok(res, { mfa_enabled: true });
});

router.post('/admin/mfa/disable', authenticate, requireRole('admin'), async (req, res) => {
  const totp = String(req.body?.totp || '');
  const password = String(req.body?.password || '');
  const db = getDb();
  const user = db.prepare(`SELECT password_hash, mfa_secret FROM users WHERE id = ?`).get(req.user!.sub) as any;
  if (!user?.password_hash || !(await comparePassword(password, user.password_hash)) || !user.mfa_secret || !verifyTotp(user.mfa_secret, totp)) {
    return fail(res, 400, 'MFA_INVALID', 'Password and authenticator code are required');
  }
  db.prepare(`UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE id = ?`).run(req.user!.sub);
  writeAuditLog({ actorId: req.user!.sub, actorRole: 'admin', action: 'ADMIN_MFA_DISABLED', entityType: 'user', entityId: req.user!.sub, ipAddress: req.ip });
  return ok(res, { mfa_enabled: false });
});

export default router;
