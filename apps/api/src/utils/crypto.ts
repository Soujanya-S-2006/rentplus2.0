import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export interface AccessTokenPayload {
  sub: string;
  role: 'owner' | 'tenant' | 'admin';
  email?: string | null;
  name: string;
}

export function hashValue(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateOtp(): string {
  return String(crypto.randomInt(100000, 999999));
}

export function generatePublicToken(length = 12): string {
  return crypto.randomBytes(length).toString('base64url').slice(0, length);
}

export function signDocumentToken(docId: string, adminId: string): string {
  return jwt.sign({ docId, adminId, purpose: 'private_doc' }, config.jwtAccessSecret, {
    expiresIn: '10m',
  });
}

export function verifyDocumentToken(token: string): { docId: string; adminId: string } {
  const payload = jwt.verify(token, config.jwtAccessSecret) as {
    docId: string;
    adminId: string;
    purpose: string;
  };
  if (payload.purpose !== 'private_doc') {
    throw new Error('Invalid document token purpose');
  }
  return { docId: payload.docId, adminId: payload.adminId };
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, config.jwtAccessSecret, {
    expiresIn: config.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function signRefreshToken(userId: string): string {
  return jwt.sign({ sub: userId, jti: crypto.randomUUID() }, config.jwtRefreshSecret, {
    expiresIn: config.jwtRefreshExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, config.jwtAccessSecret) as AccessTokenPayload;
}

export function verifyRefreshToken(token: string): { sub: string; jti: string } {
  return jwt.verify(token, config.jwtRefreshSecret) as { sub: string; jti: string };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
