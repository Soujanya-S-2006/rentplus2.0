import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, AccessTokenPayload } from '../utils/crypto.js';
import { ACCESS_COOKIE, isValidCsrf, parseCookies } from '../utils/cookies.js';
import { fail } from '../utils/response.js';
import { getDb } from '../db/database.js';

export type UserRole = 'owner' | 'tenant' | 'admin';
export type KycStatus =
  | 'NOT_SUBMITTED'
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'VERIFIED'
  | 'REJECTED'
  | 'RESUBMISSION_REQUIRED';

export interface AuthUser extends AccessTokenPayload {
  role: UserRole;
  sid?: string;
  authMethod: 'bearer' | 'cookie';
  emailVerified: boolean;
  mobileVerified: boolean;
  kycStatus: KycStatus;
  mfaEnabled: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface DbUserRow {
  id: string;
  role: UserRole;
  name: string;
  email: string | null;
  mobile: string | null;
  status: string;
  email_verified_at: string | null;
  mobile_verified_at: string | null;
  locked_until: string | null;
  mfa_enabled: number;
  kyc_status: KycStatus | null;
}

function resolveUser(token: string, method: 'bearer' | 'cookie'): AuthUser | { error: number; code: string; message: string } {
  let payload: AccessTokenPayload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return { error: 401, code: 'TOKEN_INVALID', message: 'Access token is invalid or expired' };
  }

  const db = getDb();
  const user = db.prepare(`
    SELECT u.id, u.role, u.name, u.email, u.mobile, u.status, u.email_verified_at,
           u.mobile_verified_at, u.locked_until, u.mfa_enabled, op.kyc_status
    FROM users u
    LEFT JOIN owner_profiles op ON op.user_id = u.id
    WHERE u.id = ? AND u.deleted_at IS NULL
  `).get(payload.sub) as DbUserRow | undefined;

  if (!user) return { error: 401, code: 'UNAUTHORIZED', message: 'Account no longer exists' };
  if (user.status === 'suspended') {
    return { error: 403, code: 'ACCOUNT_SUSPENDED', message: 'Your account has been suspended by an administrator' };
  }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    return { error: 423, code: 'ACCOUNT_LOCKED', message: 'Too many failed login attempts. Try again later.' };
  }

  // Session validity: a revoked session invalidates all its access tokens immediately.
  if (payload.sid) {
    const session = db.prepare(`
      SELECT id FROM refresh_tokens
      WHERE session_id = ? AND user_id = ? AND revoked_at IS NULL
        AND access_expires_at IS NOT NULL AND access_expires_at > ?
      LIMIT 1
    `).get(payload.sid, user.id, new Date().toISOString()) as any;
    if (!session) {
      return { error: 401, code: 'SESSION_REVOKED', message: 'Session has been revoked. Please sign in again.' };
    }
  }

  // Role is ALWAYS taken from the database, never from the client token/body/localStorage.
  return {
    sub: user.id,
    role: user.role,
    name: user.name,
    email: user.email,
    sid: payload.sid,
    authMethod: method,
    emailVerified: Boolean(user.email_verified_at),
    mobileVerified: Boolean(user.mobile_verified_at),
    kycStatus: user.kyc_status || 'NOT_SUBMITTED',
    mfaEnabled: Boolean(user.mfa_enabled),
  };
}

function hasBearerHeader(req: Request): boolean {
  return Boolean(req.headers.authorization?.startsWith('Bearer '));
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const cookieToken = parseCookies(req)[ACCESS_COOKIE];
  const bearer = hasBearerHeader(req);
  const token = bearer ? req.headers.authorization!.slice(7).trim() : cookieToken;
  const method: 'bearer' | 'cookie' = bearer ? 'bearer' : 'cookie';

  if (!token) {
    return fail(res, 401, 'UNAUTHORIZED', 'Authentication token is required');
  }
  const resolved = resolveUser(token, method);
  if ('error' in resolved) {
    return fail(res, resolved.error, resolved.code, resolved.message);
  }
  if (method === 'cookie' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !isValidCsrf(req)) {
    return fail(res, 403, 'CSRF_INVALID', 'Invalid or missing CSRF token');
  }
  req.user = resolved;
  next();
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const cookieToken = parseCookies(req)[ACCESS_COOKIE];
  const bearer = hasBearerHeader(req);
  const token = bearer ? req.headers.authorization!.slice(7).trim() : cookieToken;
  if (token) {
    const resolved = resolveUser(token, bearer ? 'bearer' : 'cookie');
    if (!('error' in resolved)) req.user = resolved;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return fail(res, 401, 'UNAUTHORIZED', 'Authentication required');
    if (!roles.includes(req.user.role)) {
      return fail(res, 403, 'FORBIDDEN', `This action requires one of these roles: ${roles.join(', ')}`);
    }
    next();
  };
}

export function requireContactVerified(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return fail(res, 401, 'UNAUTHORIZED', 'Authentication required');
  if (!req.user.emailVerified || !req.user.mobileVerified) {
    return fail(res, 403, 'CONTACT_NOT_VERIFIED', 'Verify your email address and mobile number before continuing');
  }
  next();
}

export function requireVerifiedOwner(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return fail(res, 401, 'UNAUTHORIZED', 'Authentication required');
  if (req.user.role !== 'owner') return fail(res, 403, 'FORBIDDEN', 'Only property owners can perform this action');
  if (req.user.kycStatus !== 'VERIFIED') {
    return fail(res, 403, 'KYC_NOT_VERIFIED', 'Your owner KYC must be VERIFIED by an administrator before publishing listings');
  }
  next();
}
