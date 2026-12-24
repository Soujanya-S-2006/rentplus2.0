import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export interface AccessTokenPayload {
  sub: string;
  role: 'owner' | 'tenant' | 'admin';
  email?: string | null;
  name: string;
  sid?: string;
  tokenType?: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  sid: string;
  fid: string;
  tokenType: 'refresh';
}

export const BCRYPT_ROUNDS = 12;

export function hashValue(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function generateOtp(): string {
  return String(crypto.randomInt(100000, 999999));
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generatePublicToken(length = 12): string {
  return crypto.randomBytes(length).toString('base64url').slice(0, length);
}

export function signDocumentToken(docId: string, adminId: string, purpose: 'private_doc' | 'kyc_doc'): string {
  return jwt.sign({ docId, adminId, purpose }, config.jwtAccessSecret, {
    expiresIn: '10m',
  });
}

export function verifyDocumentToken(token: string, expectedPurpose: 'private_doc' | 'kyc_doc'): { docId: string; adminId: string } {
  const payload = jwt.verify(token, config.jwtAccessSecret) as {
    docId: string;
    adminId: string;
    purpose: string;
  };
  if (payload.purpose !== expectedPurpose) {
    throw new Error('Invalid document token purpose');
  }
  return { docId: payload.docId, adminId: payload.adminId };
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign({ ...payload, tokenType: 'access' }, config.jwtAccessSecret, {
    expiresIn: config.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function signRefreshToken(userId: string, sessionId: string, familyId: string): { token: string; jti: string } {
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    { sub: userId, jti, sid: sessionId, fid: familyId, tokenType: 'refresh' },
    config.jwtRefreshSecret,
    { expiresIn: config.jwtRefreshExpiresIn as jwt.SignOptions['expiresIn'] }
  );
  return { token, jti };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const payload = jwt.verify(token, config.jwtAccessSecret) as AccessTokenPayload;
  if (payload.tokenType !== 'access') throw new Error('Invalid access token type');
  return payload;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const payload = jwt.verify(token, config.jwtRefreshSecret) as RefreshTokenPayload;
  if (payload.tokenType !== 'refresh') throw new Error('Invalid refresh token type');
  return payload;
}

export function getAccessTokenTtlSeconds(): number {
  const raw = config.jwtAccessExpiresIn;
  const match = /^(\d+)([smhd])$/.exec(raw);
  if (!match) return 15 * 60;
  const unit: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  return Number(match[1]) * unit[match[2]];
}

export function getRefreshTokenTtlSeconds(): number {
  const raw = config.jwtRefreshExpiresIn;
  const match = /^(\d+)([smhd])$/.exec(raw);
  if (!match) return 7 * 86400;
  const unit: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  return Number(match[1]) * unit[match[2]];
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function isPasswordStrong(password: string): boolean {
  return (
    password.length >= 10 &&
    password.length <= 128 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}
