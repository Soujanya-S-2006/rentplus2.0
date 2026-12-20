import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { getDb } from './db/database.js';
import { runSeed } from './db/seed.js';
import { logger } from './utils/logger.js';
import { fail, ok } from './utils/response.js';
import authRoutes from './routes/auth.js';
import ownerRoutes from './routes/owner.js';
import propertiesRoutes from './routes/properties.js';
import searchRoutes from './routes/search.js';
import socialRoutes from './routes/social.js';
import adminRoutes from './routes/admin.js';

const app = express();

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  })
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:') || origin === config.corsOrigin) {
        return callback(null, true);
      }
      return callback(null, true);
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// Static property photos & seed images
app.use('/uploads', express.static(config.uploadsDir));

// Health check
app.get('/health', (_req, res) => {
  const db = getDb();
  const propCount = (db.prepare(`SELECT COUNT(*) as c FROM properties WHERE deleted_at IS NULL`).get() as any).c;
  return ok(res, {
    service: 'rentplus-api',
    status: 'healthy',
    database: 'sqlite',
    db_path: config.sqliteDbPath,
    properties_count: propCount,
    sandbox_adapters: {
      otp: config.otpProvider,
      ekyc: config.ekycProvider,
      storage: config.storageProvider,
    },
    timestamp: new Date().toISOString(),
  });
});

// Mount API v1 routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/owners', ownerRoutes);
app.use('/api/v1/properties', propertiesRoutes);
app.use('/api/v1/search', searchRoutes);
app.use('/api/v1', searchRoutes); // exposes /api/v1/localities
app.use('/api/v1', socialRoutes); // exposes /p/:token, /shortlists, /enquiries, /chat, /tours, /copilot, /notifications
app.use('/api/v1/admin', adminRoutes);

// 404 handler
app.use('/api', (_req, res) => {
  return fail(res, 404, 'ENDPOINT_NOT_FOUND', 'Requested API endpoint does not exist');
});

// Centralized error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err }, 'Unhandled API error');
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
