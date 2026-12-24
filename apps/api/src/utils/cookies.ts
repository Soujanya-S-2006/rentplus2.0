import { Request, Response } from 'express';
import { config } from '../config.js';
import { generateSecureToken, timingSafeEqual } from './crypto.js';

export const ACCESS_COOKIE = 'rp_access';
export const REFRESH_COOKIE = 'rp_refresh';
export const CSRF_COOKIE = 'rp_csrf';
export const CSRF_HEADER = 'x-csrf-token';

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    let value = part.slice(idx + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // keep raw value
    }
    out[key] = value;
  }
  return out;
}

function serializeCookie(name: string, value: string, opts: { maxAge?: number; path?: string; httpOnly?: boolean; sameSite?: string; secure?: boolean }) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path || '/'}`);
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.httpOnly) parts.push('HttpOnly');
  parts.push(`SameSite=${opts.sameSite || config.cookieSameSite}`);
  if (opts.secure ?? config.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string, accessTtl: number, refreshTtl: number): string {
  const csrfToken = generateSecureToken(32);
  res.append('Set-Cookie', serializeCookie(ACCESS_COOKIE, accessToken, {
    maxAge: accessTtl, path: '/', httpOnly: true,
  }));
  res.append('Set-Cookie', serializeCookie(REFRESH_COOKIE, refreshToken, {
    maxAge: refreshTtl, path: '/api/v1/auth', httpOnly: true,
  }));
  res.append('Set-Cookie', serializeCookie(CSRF_COOKIE, csrfToken, {
    maxAge: refreshTtl, path: '/', httpOnly: false,
  }));
  return csrfToken;
}

export function clearAuthCookies(res: Response) {
  res.append('Set-Cookie', serializeCookie(ACCESS_COOKIE, '', { maxAge: 0, path: '/', httpOnly: true }));
  res.append('Set-Cookie', serializeCookie(REFRESH_COOKIE, '', { maxAge: 0, path: '/api/v1/auth', httpOnly: true }));
  res.append('Set-Cookie', serializeCookie(CSRF_COOKIE, '', { maxAge: 0, path: '/', httpOnly: false }));
}

export function isValidCsrf(req: Request): boolean {
  const cookies = parseCookies(req);
  const cookieCsrf = cookies[CSRF_COOKIE];
  const headerCsrf = String(req.headers[CSRF_HEADER] || '');
  if (!cookieCsrf || !headerCsrf || !timingSafeEqual(cookieCsrf, headerCsrf)) return false;

  // Origin / Referer defense-in-depth for cookie-authenticated state changes.
  const origin = req.headers.origin;
  if (origin) {
    const allowed = new Set([
      config.corsOrigin,
      config.publicWebUrl,
      `http://localhost:${config.port}`,
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
    if (!allowed.has(origin)) return false;
  }
  return true;
}
