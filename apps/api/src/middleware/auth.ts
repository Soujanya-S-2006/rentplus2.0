import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, AccessTokenPayload } from '../utils/crypto.js';
import { fail } from '../utils/response.js';
import { getDb } from '../db/database.js';

declare global {
  namespace Express {
    interface Request {
      user?: AccessTokenPayload;
    }
  }
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return fail(res, 401, 'UNAUTHORIZED', 'Authentication token is required');
  }
  const token = header.slice(7).trim();
  try {
    const payload = verifyAccessToken(token);
    const db = getDb();
    const user = db.prepare(`SELECT id, status FROM users WHERE id = ? AND deleted_at IS NULL`).get(payload.sub) as any;
    if (!user) {
      return fail(res, 401, 'UNAUTHORIZED', 'Account no longer exists');
    }
    if (user.status === 'suspended') {
      return fail(res, 403, 'ACCOUNT_SUSPENDED', 'Your account has been suspended by an administrator');
    }
    req.user = payload;
    next();
  } catch {
    return fail(res, 401, 'TOKEN_INVALID', 'Access token is invalid or expired');
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    try {
      const payload = verifyAccessToken(header.slice(7).trim());
      req.user = payload;
    } catch {
      // ignore invalid optional token
    }
  }
  next();
}

export function requireRole(...roles: Array<'owner' | 'tenant' | 'admin'>) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return fail(res, 401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (!roles.includes(req.user.role)) {
      return fail(res, 403, 'FORBIDDEN', `This action requires one of these roles: ${roles.join(', ')}`);
    }
    next();
  };
}
