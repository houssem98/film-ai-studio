import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/app.ts';
import { config } from './server/config.ts';
import { logEvent } from './server/logger.ts';
import { initGenerationWorker } from './server/services/gen/worker.ts';
import { initRenderWorker } from './server/services/renderWorker.ts';

async function startServer() {
  const app = createApiApp();
  initRenderWorker();
  initGenerationWorker();

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(config.port, '0.0.0.0', () => {
    logEvent('info', 'server_listening', {
      port: config.port,
      mode: isProd ? 'production' : 'development',
    });
    console.log(`FrameForge Studio server listening on http://0.0.0.0:${config.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FrameForge server:', err);
  process.exit(1);
});
