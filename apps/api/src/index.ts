import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { getDb } from './db/database.js';
import { runSeed } from './db/seed.js';
import { logger } from './utils/logger.js';
import { fail, ok } from './utils/response.js';
import { allowedOrigin, cookieCsrfGuard } from './middleware/security.js';
import authRoutes from './routes/auth.js';
import ownerRoutes from './routes/owner.js';
import kycRoutes from './routes/kyc.js';
import propertiesRoutes from './routes/properties.js';
import searchRoutes from './routes/search.js';
import socialRoutes from './routes/social.js';
import adminRoutes from './routes/admin.js';

const app = express();

app.set('trust proxy', 1);
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
    frameguard: { action: 'deny' },
  })
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!allowedOrigin(origin)) {
        return callback(new Error('Origin not allowed by CORS'));
      }
      return callback(null, true);
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieCsrfGuard);

// ONLY public property photos and seed images are served statically.
// KYC and ownership documents live in uploads/private and are NEVER exposed statically.
app.use('/uploads/public', express.static(config.publicUploadsDir, { dotfiles: 'deny', index: false }));
app.use('/uploads/seed', express.static(config.seedUploadsDir, { dotfiles: 'deny', index: false }));
app.use('/uploads/private', (_req, res) => fail(res, 404, 'NOT_FOUND', 'Private documents are not publicly accessible'));

// Health check
app.get('/health', (_req, res) => {
  const db = getDb();
  const propCount = (db.prepare(`SELECT COUNT(*) as c FROM properties WHERE status = 'APPROVED' AND deleted_at IS NULL`).get() as any).c;
  return ok(res, {
    service: 'rentplus-api',
    status: 'healthy',
    database: 'sqlite',
    db_path: config.sqliteDbPath,
    approved_properties_count: propCount,
    sandbox_adapters: {
      otp: config.otpProvider,
      ekyc: config.ekycProvider,
      email: config.emailProvider,
      storage: config.storageProvider,
      sandbox_enabled: config.sandboxAdaptersEnabled,
    },
    timestamp: new Date().toISOString(),
  });
});

// Mount API v1 routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/owners', ownerRoutes);
app.use('/api/v1/owners/kyc', kycRoutes);
app.use('/api/v1/properties', propertiesRoutes);
app.use('/api/v1/search', searchRoutes);
app.use('/api/v1', searchRoutes); // exposes /api/v1/localities
app.use('/api/v1', socialRoutes); // /p/:token, /shortlists, /enquiries, /chat, /tours, /copilot, /notifications
app.use('/api/v1/admin', adminRoutes);

// 404 handler
app.use('/api', (_req, res) => {
  return fail(res, 404, 'ENDPOINT_NOT_FOUND', 'Requested API endpoint does not exist');
});

// Centralized error handler — never leak stack traces or internals
app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Unhandled API error');
  if (err.type === 'entity.too.large') {
    return fail(res, 413, 'PAYLOAD_TOO_LARGE', 'Uploaded payload exceeds the allowed size limit');
  }
  if (err.message === 'Origin not allowed by CORS') {
    return fail(res, 403, 'CORS_DENIED', 'Origin not allowed');
  }
  return fail(res, 500, 'INTERNAL_ERROR', config.env === 'development' ? err.message : 'An unexpected server error occurred');
});

async function bootstrap() {
  getDb();
  await runSeed();
  app.listen(config.port, '0.0.0.0', () => {
    logger.info(`RentPlus API running on http://localhost:${config.port} (SQLite: ${config.sqliteDbPath})`);
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start RentPlus API');
  process.exit(1);
});
