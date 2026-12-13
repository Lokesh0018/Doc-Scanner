import { accountRoutes } from './routes/accounts.js';
import { appUpdateRoutes } from './routes/app-updates.js';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { json, type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Deps } from './context.js';
import { errorHandler, notFound } from './errors.js';
import { documentRoutes } from './routes/documents.js';
import { identityRoutes } from './routes/identity.js';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'public');

export function createApp(deps: Deps): Express {
  const app = express();
  app.disable('x-powered-by');
  if (deps.cfg.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'img-src': ["'self'", 'blob:', 'data:'],
          'object-src': ["'self'", 'blob:'],
          'frame-src': ["'self'", 'blob:'],
          'frame-ancestors': ["'none'"],
        },
      },
      strictTransportSecurity: deps.cfg.isProd ? { maxAge: 31536000, includeSubDomains: false } : false,
    }),
  );

  // Request id + privacy-preserving access log (route template only: no ids, titles or IPs).
  app.use((req, res, next) => {
    const id = randomUUID();
    res.locals.requestId = id;
    res.setHeader('X-Request-Id', id);
    const t0 = process.hrtime.bigint();
    res.on('finish', () => {
      if (deps.cfg.NODE_ENV === 'test') {
        return;
      }
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path.startsWith('/api') ? 'unmatched' : 'static';
      console.log(JSON.stringify({ t: new Date().toISOString(), id, m: req.method, route, s: res.statusCode, ms: Math.round(ms) }));
    });
    next();
  });

  const api = express.Router();
  api.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: deps.cfg.NODE_ENV === 'test' ? 100000 : 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, res) =>
        res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down.' } }),
    }),
  );
  api.use(json({ limit: '64kb' }));
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.get('/health', async (_req, res) => {
    const out: Record<string, string> = { status: 'ok', version: '0.1.0' };
    try {
      await deps.db.query('SELECT 1');
      out.db = 'ok';
    } catch {
      out.db = 'error';
      out.status = 'degraded';
    }
    out.storage = (await deps.store.exists('tmp')) ? 'ok' : 'error';
    if (out.storage !== 'ok') {
      out.status = 'degraded';
    }
    res.status(out.status === 'ok' ? 200 : 503).json(out);
  });

  api.use(appUpdateRoutes(deps.releasesDir));
  api.use(accountRoutes(deps));
  api.use(identityRoutes(deps));
  api.use(documentRoutes(deps));
  api.use((_req, _res, next) => next(notFound()));
  app.use('/api', api);

  // Short link for installing the app on a new phone.
  app.get('/download', (_req, res) => res.redirect(302, '/api/app/android/apk'));

  // Web app (Phase 8). Until it is built, public/ holds an honest status page.
  if (existsSync(PUBLIC_DIR)) {
    app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
