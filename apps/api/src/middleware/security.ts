import rateLimit from 'express-rate-limit';
import { Request, Response, NextFunction } from 'express';
import { config } from '../config.js';
import { isValidCsrf, parseCookies, ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE } from '../utils/cookies.js';
import { fail } from '../utils/response.js';

function rateLimitMessage(message: string) {
  return { success: false, data: null, error: { code: 'RATE_LIMITED', message } };
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AUTH_RATE_LIMIT_MAX || 12),
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage('Too many authentication attempts. Please wait 15 minutes and try again.'),
});

export const otpRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.OTP_RATE_LIMIT_MAX || 8),
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage('Too many OTP requests. Please wait 15 minutes and try again.'),
});

export const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.PASSWORD_RESET_RATE_LIMIT_MAX || 6),
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage('Too many password reset requests. Please wait 15 minutes.'),
});

export const uploadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage('Too many upload requests. Please try again later.'),
});

/**
 * CSRF protection for endpoints authenticated by ambient cookies (refresh, logout, etc.).
 * Bearer-token clients are exempt because they do not rely on ambient browser credentials.
 */
export function cookieCsrfGuard(req: Request, res: Response, next: NextFunction) {
  const cookies = parseCookies(req);
  const hasCookies = Boolean(cookies[ACCESS_COOKIE] || cookies[REFRESH_COOKIE] || cookies[CSRF_COOKIE]);
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (hasCookies && !hasBearer && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (!isValidCsrf(req)) {
      return fail(res, 403, 'CSRF_INVALID', 'Invalid or missing CSRF token');
    }
  }
  next();
}

export function allowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const allowed = new Set([
    config.corsOrigin,
    config.publicWebUrl,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    `http://localhost:${config.port}`,
    `http://127.0.0.1:${config.port}`,
  ]);
  return allowed.has(origin);
}
