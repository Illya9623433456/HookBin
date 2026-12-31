import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AppError } from './http/errors.ts';
import { sendJson } from './http/respond.ts';
import { Router } from './http/router.ts';
import { createStaticHandler } from './http/static.ts';
import { LiveHub } from './live/liveHub.ts';
import { BinRepository } from './repositories/binRepository.ts';
import { RequestRepository } from './repositories/requestRepository.ts';
import { ResponseRepository } from './repositories/responseRepository.ts';
import { registerApi } from './routes/api.ts';
import { captureHandler } from './routes/capture.ts';
import { BinService } from './services/binService.ts';
import type { Config } from './types.ts';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export interface Services {
  liveHub: LiveHub;
  binService: BinService;
}

export function createServices(db: DatabaseSync, config: Config): Services {
  const liveHub = new LiveHub();
  return {
    liveHub,
    binService: new BinService(new BinRepository(db), new RequestRepository(db), new ResponseRepository(db), liveHub, config),
  };
}

function logRequest(req: IncomingMessage, res: ServerResponse, started: number): void {
  if (process.env.NODE_ENV === 'test') return;
  res.on('finish', () => {
    console.log(`${req.method} ${req.url} ${res.statusCode} – ${(performance.now() - started).toFixed(0)} ms`);
  });
}

function sendError(res: ServerResponse, error: unknown): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (error instanceof AppError) {
    sendJson(res, error.statusCode, { error: { message: error.message, ...(error.details && { details: error.details }) } });
    return;
  }
  console.error(error);
  sendJson(res, 500, { error: { message: 'Internal server error' } });
}

export function createApp(services: Services, config: Config): RequestListener {
  const router = new Router();
  const files = createStaticHandler(PUBLIC_DIR);

  router.all('/h/:binId/*', captureHandler(services.binService, config));
  registerApi(router, services.binService, services.liveHub, config);
  router.get('/b/:binId', async ({ req, res }) => {
    await files.sendFile(req, res, 'bin.html');
  });

  return async (req, res) => {
    logRequest(req, res, performance.now());
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    try {
      const url = new URL(req.url ?? '/', 'http://hookbin.local');
      const match = router.match(req.method ?? 'GET', url.pathname);
      if (match && 'handler' in match) {
        await match.handler({ req, res, params: match.params, url });
        return;
      }
      if (match && 'allowed' in match) {
        sendJson(res, 405, { error: { message: `Method ${req.method} not allowed` } }, { Allow: match.allowed.join(', ') });
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: { message: `Route ${req.method} ${url.pathname} not found` } });
        return;
      }
      if (await files.serve(req, res, url.pathname)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (error) {
      sendError(res, error);
    }
  };
}
