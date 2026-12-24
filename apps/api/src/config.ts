import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const apiRoot = path.resolve(__dirname, '..');
const env = process.env.NODE_ENV || 'development';
const isProduction = env === 'production';

function requireSecret(value: string | undefined, fallbackName: string): string {
  if (value && value.length >= 32) return value;
  if (isProduction) {
    throw new Error(`Missing or weak ${fallbackName}: set a random secret of at least 32 characters in .env`);
  }
  // Stable per-process development fallback — never used in production.
  return crypto.createHash('sha256').update(`rentplus-dev-${fallbackName}-${process.pid}`).digest('hex');
}

export const config = {
  env,
  isProduction,
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  publicWebUrl: process.env.PUBLIC_WEB_URL || 'http://localhost:5173',
  sqliteDbPath: path.resolve(apiRoot, process.env.SQLITE_DB_PATH || './data/rentplus.db'),
  uploadsDir: path.resolve(apiRoot, './uploads'),
  publicUploadsDir: path.resolve(apiRoot, './uploads/public'),
  privateUploadsDir: path.resolve(apiRoot, './uploads/private'),
  kycUploadsDir: path.resolve(apiRoot, './uploads/private/kyc'),
  seedUploadsDir: path.resolve(apiRoot, './uploads/seed'),
  jwtAccessSecret: requireSecret(process.env.JWT_ACCESS_SECRET, 'JWT_ACCESS_SECRET'),
  jwtRefreshSecret: requireSecret(process.env.JWT_REFRESH_SECRET, 'JWT_REFRESH_SECRET'),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  cookieSecure: process.env.COOKIE_SECURE === 'true' || isProduction,
  cookieSameSite: (process.env.COOKIE_SAMESITE || 'lax') as 'lax' | 'strict' | 'none',
  otpProvider: (process.env.OTP_PROVIDER || 'mock') as 'mock' | 'real',
  ekycProvider: (process.env.EKYC_PROVIDER || 'manual') as 'manual' | 'sandbox',
  emailProvider: (process.env.EMAIL_PROVIDER || 'mock') as 'mock' | 'real',
  storageProvider: (process.env.STORAGE_PROVIDER || 'local') as 'local' | 's3',
  kycSandboxMode: process.env.KYC_SANDBOX_MODE === 'true' && !isProduction,
  sandboxAdaptersEnabled: !isProduction && process.env.ALLOW_SANDBOX_ADAPTERS !== 'false',
  kycDocumentRetentionDays: Number(process.env.KYC_DOCUMENT_RETENTION_DAYS || 365),
  aiServiceUrl: process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000',
  aiServiceApiKey: process.env.AI_SERVICE_API_KEY || 'rentplus-internal-dev-key',
  availabilityWindowDays: Number(process.env.AVAILABILITY_WINDOW_DAYS || 7),
  availabilityGraceHours: Number(process.env.AVAILABILITY_GRACE_HOURS || 72),
};
