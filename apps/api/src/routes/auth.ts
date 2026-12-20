import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import rateLimit from 'express-rate-limit';
import { getDb } from '../db/database.js';
import {
  comparePassword,
  generateOtp,
  hashPassword,
  hashValue,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/crypto.js';
import { fail, ok } from '../utils/response.js';
import { otpProvider } from '../adapters/otp.js';
import { authenticate } from '../middleware/auth.js';
import { writeAuditLog } from '../utils/audit.js';
import { config } from '../config.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, data: null, error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please try again later.' } },
});

function issueTokens(user: { id: string; role: 'owner' | 'tenant' | 'admin'; email?: string | null; name: string }) {
  const db = getDb();
  const accessToken = signAccessToken({
    sub: user.id,
    role: user.role,
    email: user.email || null,
    name: user.name,
  });
  const refreshToken = signRefreshToken(user.id);
  const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
  db.prepare(`
    INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(uuidv4(), user.id, hashValue(refreshToken), expiresAt);
  return { accessToken, refreshToken };
}

function getSafeUser(userId: string) {
  const db = getDb();
  const user = db.prepare(`
    SELECT id, role, name, email, mobile, status, avatar_url, created_at
    FROM users WHERE id = ? AND deleted_at IS NULL
  `).get(userId) as any;
  if (!user) return null;

  let profile: any = null;
  if (user.role === 'owner') {
    profile = db.prepare(`SELECT * FROM owner_profiles WHERE user_id = ?`).get(user.id);
  } else if (user.role === 'tenant') {
    profile = db.prepare(`SELECT * FROM tenant_profiles WHERE user_id = ?`).get(user.id);
  }
  return { ...user, profile };
}

// POST /api/v1/auth/otp/request
router.post('/otp/request', authLimiter, async (req, res) => {
  const schema = z.object({
    mobile: z.string().regex(/^\+?[0-9]{10,13}$/, 'Enter a valid 10-digit mobile number (optional +91)'),
    role: z.enum(['owner', 'tenant']).default('tenant'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid mobile input', parsed.error.flatten());
  }

  const normalizedMobile = parsed.data.mobile.startsWith('+')
    ? parsed.data.mobile
    : `+91${parsed.data.mobile.replace(/^0+/, '')}`;
  const db = getDb();
  const otp = generateOtp();
  const otpHash = hashValue(`${normalizedMobile}:${otp}`);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  db.prepare(`
    INSERT INTO otp_requests (id, mobile, role, otp_hash, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(uuidv4(), normalizedMobile, parsed.data.role, otpHash, expiresAt);

  const sendResult = await otpProvider.send(
    normalizedMobile,
    `Your RentPlus verification OTP is ${otp}. Valid for 5 minutes.`,
    otp
  );

  return ok(res, {
    mobile: normalizedMobile,
    role: parsed.data.role,
    expires_in_seconds: 300,
    provider: sendResult.provider,
    sandbox_note: sendResult.sandbox_note,
    ...(config.env === 'development' ? { dev_otp: otp } : {}),
  });
});

// POST /api/v1/auth/otp/verify
router.post('/otp/verify', authLimiter, async (req, res) => {
  const schema = z.object({
    mobile: z.string().min(10).max(15),
    otp: z.string().length(6, 'OTP must be 6 digits'),
    role: z.enum(['owner', 'tenant']).default('tenant'),
    name: z.string().min(2).max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid OTP input');
  }

  const normalizedMobile = parsed.data.mobile.startsWith('+')
    ? parsed.data.mobile
    : `+91${parsed.data.mobile.replace(/^0+/, '')}`;
  const db = getDb();

  const record = db.prepare(`
    SELECT * FROM otp_requests
    WHERE mobile = ? AND consumed_at IS NULL
    ORDER BY created_at DESC LIMIT 1
  `).get(normalizedMobile) as any;

  if (!record) {
    return fail(res, 400, 'OTP_NOT_FOUND', 'No active OTP request found. Please request a new OTP.');
  }
  if (record.attempts >= 3) {
    return fail(res, 429, 'OTP_MAX_ATTEMPTS', 'Maximum OTP attempts exceeded. Please request a new OTP.');
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    return fail(res, 400, 'OTP_EXPIRED', 'OTP has expired. Please request a new one.');
  }

  const expectedHash = hashValue(`${normalizedMobile}:${parsed.data.otp}`);
  if (expectedHash !== record.otp_hash) {
    db.prepare(`UPDATE otp_requests SET attempts = attempts + 1 WHERE id = ?`).run(record.id);
    return fail(res, 400, 'OTP_INVALID', `Incorrect OTP. ${2 - record.attempts} attempt(s) remaining.`);
  }

  db.prepare(`UPDATE otp_requests SET consumed_at = datetime('now') WHERE id = ?`).run(record.id);

  let user = db.prepare(`SELECT * FROM users WHERE mobile = ? AND deleted_at IS NULL`).get(normalizedMobile) as any;
  if (!user) {
    const newId = uuidv4();
    const displayName = parsed.data.name?.trim() || (parsed.data.role === 'owner' ? 'Property Owner' : 'RentPlus Tenant');
    db.prepare(`
      INSERT INTO users (id, role, name, mobile, status)
      VALUES (?, ?, ?, ?, 'active')
    `).run(newId, parsed.data.role, displayName, normalizedMobile);

    if (parsed.data.role === 'owner') {
      db.prepare(`INSERT INTO owner_profiles (user_id, ekyc_status) VALUES (?, 'pending')`).run(newId);
    } else {
      db.prepare(`INSERT INTO tenant_profiles (user_id) VALUES (?)`).run(newId);
    }
    user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(newId) as any;
  }

  if (user.status === 'suspended') {
    return fail(res, 403, 'ACCOUNT_SUSPENDED', 'Account has been suspended.');
  }

  const tokens = issueTokens(user);
  writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: 'USER_LOGIN_OTP',
    entityType: 'user',
    entityId: user.id,
    ipAddress: req.ip,
  });

  return ok(res, { ...tokens, user: getSafeUser(user.id) });
});

// POST /api/v1/auth/register (Email + password sign up for owner or tenant)
router.post('/register', authLimiter, async (req, res) => {
  const schema = z.object({
    name: z.string().min(2, 'Full name is required').max(80),
    email: z.string().email('Enter a valid email address'),
    mobile: z.string().regex(/^\+?[0-9]{10,13}$/, 'Enter a valid 10-digit mobile number').optional().or(z.literal('')),
    password: z.string().min(6, 'Password must be at least 6 characters').max(100),
    role: z.enum(['owner', 'tenant']).default('tenant'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid registration data', parsed.error.flatten());
  }

  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  const exists = db.prepare(`SELECT id FROM users WHERE LOWER(email) = ?`).get(email);
  if (exists) {
    return fail(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists. Please sign in.');
  }

  const normalizedMobile = parsed.data.mobile
    ? parsed.data.mobile.startsWith('+')
      ? parsed.data.mobile
      : `+91${parsed.data.mobile.replace(/^0+/, '')}`
    : null;
  if (normalizedMobile) {
    const mobileExists = db.prepare(`SELECT id FROM users WHERE mobile = ?`).get(normalizedMobile);
    if (mobileExists) {
      return fail(res, 409, 'MOBILE_EXISTS', 'This mobile number is already registered.');
    }
  }

  const id = uuidv4();
  const passwordHash = await hashPassword(parsed.data.password);
  db.prepare(`
    INSERT INTO users (id, role, name, email, mobile, password_hash, status)
    VALUES (?, ?, ?, ?, ?, ?, 'active')
  `).run(id, parsed.data.role, parsed.data.name.trim(), email, normalizedMobile, passwordHash);

  if (parsed.data.role === 'owner') {
    db.prepare(`INSERT INTO owner_profiles (user_id, ekyc_status) VALUES (?, 'pending')`).run(id);
  } else {
    db.prepare(`INSERT INTO tenant_profiles (user_id) VALUES (?)`).run(id);
  }

  const tokens = issueTokens({ id, role: parsed.data.role, email, name: parsed.data.name.trim() });
  writeAuditLog({ actorId: id, actorRole: parsed.data.role, action: 'USER_REGISTERED', entityType: 'user', entityId: id, ipAddress: req.ip });

  return ok(res, { ...tokens, user: getSafeUser(id) }, 201);
});

// POST /api/v1/auth/login (Email + password sign in for any role)
router.post('/login', authLimiter, async (req, res) => {
  const schema = z.object({
    email: z.string().email('Enter a valid email address'),
    password: z.string().min(1, 'Password is required'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid credentials');
  }

  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  const user = db.prepare(`SELECT * FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL`).get(email) as any;
  if (!user || !user.password_hash) {
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  const match = await comparePassword(parsed.data.password, user.password_hash);
  if (!match) {
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (user.status === 'suspended') {
    return fail(res, 403, 'ACCOUNT_SUSPENDED', 'Your account has been suspended by an administrator.');
  }

  const tokens = issueTokens(user);
  writeAuditLog({ actorId: user.id, actorRole: user.role, action: 'USER_LOGIN_PASSWORD', entityType: 'user', entityId: user.id, ipAddress: req.ip });
  return ok(res, { ...tokens, user: getSafeUser(user.id) });
});

// POST /api/v1/auth/admin/login (PRD alias)
router.post('/admin/login', authLimiter, async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', 'Email and password are required');
  }
  const db = getDb();
  const user = db.prepare(`SELECT * FROM users WHERE LOWER(email) = ? AND role = 'admin' AND deleted_at IS NULL`)
    .get(parsed.data.email.trim().toLowerCase()) as any;
  if (!user || !user.password_hash || !(await comparePassword(parsed.data.password, user.password_hash))) {
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid admin credentials.');
  }
  const tokens = issueTokens(user);
  writeAuditLog({ actorId: user.id, actorRole: 'admin', action: 'ADMIN_LOGIN', entityType: 'user', entityId: user.id, ipAddress: req.ip });
  return ok(res, { ...tokens, user: getSafeUser(user.id) });
});

// POST /api/v1/auth/refresh
router.post('/refresh', (req, res) => {
  const { refreshToken } = req.body || {};
  if (!refreshToken || typeof refreshToken !== 'string') {
    return fail(res, 400, 'MISSING_TOKEN', 'Refresh token is required');
  }
  try {
    const payload = verifyRefreshToken(refreshToken);
    const db = getDb();
    const tokenHash = hashValue(refreshToken);
    const stored = db.prepare(`
      SELECT * FROM refresh_tokens WHERE token_hash = ? AND revoked_at IS NULL
    `).get(tokenHash) as any;
    if (!stored || new Date(stored.expires_at).getTime() < Date.now()) {
      return fail(res, 401, 'INVALID_REFRESH', 'Refresh token is invalid or expired');
    }
    const user = db.prepare(`SELECT * FROM users WHERE id = ? AND deleted_at IS NULL`).get(payload.sub) as any;
    if (!user || user.status === 'suspended') {
      return fail(res, 401, 'UNAUTHORIZED', 'User not authorized');
    }
    // Rotate refresh token
    db.prepare(`UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE id = ?`).run(stored.id);
    const tokens = issueTokens(user);
    return ok(res, { ...tokens, user: getSafeUser(user.id) });
  } catch {
    return fail(res, 401, 'INVALID_REFRESH', 'Refresh token could not be verified');
  }
});

// POST /api/v1/auth/logout
router.post('/logout', (req, res) => {
  const { refreshToken } = req.body || {};
  if (refreshToken && typeof refreshToken === 'string') {
    const db = getDb();
    db.prepare(`UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE token_hash = ?`).run(hashValue(refreshToken));
  }
  return ok(res, { logged_out: true });
});

// GET /api/v1/me
router.get('/me', authenticate, (req, res) => {
  const user = getSafeUser(req.user!.sub);
  if (!user) return fail(res, 404, 'NOT_FOUND', 'User not found');
  return ok(res, user);
});

export default router;
