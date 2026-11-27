import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import { ensureStorageDirectories } from './config.ts';
import { getDb } from './db.ts';
import { logEvent } from './logger.ts';
import { accountRouter } from './routes/account.ts';
import { fightEditRouter } from './routes/fightEdit.ts';
import { generationRouter } from './routes/generation.ts';
import { mediaRouter } from './routes/media.ts';
import { productionRouter } from './routes/production.ts';
import { projectsRouter } from './routes/projects.ts';
import { rendersRouter } from './routes/renders.ts';

// Simple in-memory sliding-window rate limiter for heavy AI/render endpoints
const rateBuckets = new Map<string, number[]>();

function apiRateLimit(maxPerMinute: number): express.RequestHandler {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path.split('/').slice(0, 4).join('/')}`;
    const now = Date.now();
    const hits = (rateBuckets.get(key) ?? []).filter((t) => now - t < 60_000);
    if (hits.length >= maxPerMinute) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment and retry.' });
      return;
    }
    hits.push(now);
    rateBuckets.set(key, hits);
    next();
  };
}

export function createApiApp(): Express {
  ensureStorageDirectories();
  getDb();

  const app = express();
  app.disable('x-powered-by');
  app.use(cookieParser());
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path !== '/health') {
        logEvent('info', 'http_request', {
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - start,
        });
      }
    });
    next();
  });

  app.use('/api/projects/:projectId/analyze', apiRateLimit(20));
  app.use('/api/projects/:projectId/renders', apiRateLimit(20));
  app.use('/api/projects/:projectId/generations', apiRateLimit(20));
  app.use('/api/projects/:projectId/character-shots', apiRateLimit(20));
  app.use('/api/projects/:projectId/fight-edit', apiRateLimit(20));

  app.use('/api', accountRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api', mediaRouter);
  app.use('/api', productionRouter);
  app.use('/api', rendersRouter);
  app.use('/api', generationRouter);
  app.use('/api', fightEditRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}
