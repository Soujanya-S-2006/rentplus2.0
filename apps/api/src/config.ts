import path from 'path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const apiRoot = path.resolve(__dirname, '..');

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  publicWebUrl: process.env.PUBLIC_WEB_URL || 'http://localhost:5173',
  sqliteDbPath: path.resolve(apiRoot, process.env.SQLITE_DB_PATH || './data/rentplus.db'),
  uploadsDir: path.resolve(apiRoot, './uploads'),
  publicUploadsDir: path.resolve(apiRoot, './uploads/public'),
  privateUploadsDir: path.resolve(apiRoot, './uploads/private'),
  seedUploadsDir: path.resolve(apiRoot, './uploads/seed'),
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'rentplus-dev-access-secret-please-change-in-prod-32chars',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'rentplus-dev-refresh-secret-please-change-in-prod-32chars',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '4h',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  otpProvider: (process.env.OTP_PROVIDER || 'mock') as 'mock' | 'real',
  ekycProvider: (process.env.EKYC_PROVIDER || 'mock') as 'mock' | 'real',
  storageProvider: (process.env.STORAGE_PROVIDER || 'local') as 'local' | 's3',
  aiServiceUrl: process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000',
  aiServiceApiKey: process.env.AI_SERVICE_API_KEY || 'rentplus-internal-dev-key',
  availabilityWindowDays: Number(process.env.AVAILABILITY_WINDOW_DAYS || 7),
  availabilityGraceHours: Number(process.env.AVAILABILITY_GRACE_HOURS || 72),
};
