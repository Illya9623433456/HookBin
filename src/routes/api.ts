import { readJson } from '../http/body.ts';
import { sendEmpty, sendJson } from '../http/respond.ts';
import { publicOrigin } from '../http/request.ts';
import type { Context, Router } from '../http/router.ts';
import type { LiveHub } from '../live/liveHub.ts';
import type { BinService } from '../services/binService.ts';
import type { Config, LiveEvent } from '../types.ts';

const PING_EVERY_MS = 25_000;
const RESPONSE_BODY_LIMIT = 256 * 1024;

export function registerApi(router: Router, binService: BinService, liveHub: LiveHub, config: Config): void {
  const binUrl = (ctx: Context, id: string) => `${publicOrigin(ctx.req, config.trustProxy)}/h/${id}`;
  const binId = (ctx: Context) => ctx.params.binId ?? '';
  const requestId = (ctx: Context) => ctx.params.requestId ?? '';

  router.get('/api/health', ({ res }) => sendJson(res, 200, { status: 'ok', uptime: process.uptime() }));

  router.post('/api/bins', (ctx) => {
    const bin = binService.createBin();
    sendJson(ctx.res, 201, { ...bin, url: binUrl(ctx, bin.id) }, { Location: `/api/bins/${bin.id}` });
  });

  router.get('/api/bins/:binId', (ctx) => {
    const bin = binService.getBin(binId(ctx));
    sendJson(ctx.res, 200, { ...bin, url: binUrl(ctx, bin.id) });
  });

  router.put('/api/bins/:binId/response', async (ctx) => {
    binService.ensureBin(binId(ctx));
    const input = await readJson(ctx.req, RESPONSE_BODY_LIMIT);
    sendJson(ctx.res, 200, binService.setResponse(binId(ctx), input));
  });

  router.delete('/api/bins/:binId/response', (ctx) => {
    binService.resetResponse(binId(ctx));
    sendEmpty(ctx.res);
  });

  router.get('/api/bins/:binId/requests', (ctx) => {
    sendJson(ctx.res, 200, binService.listRequests(binId(ctx), ctx.url.searchParams));
  });

  router.delete('/api/bins/:binId/requests', (ctx) => {
    binService.clearRequests(binId(ctx));
    sendEmpty(ctx.res);
  });

  router.get('/api/bins/:binId/requests/:requestId', (ctx) => {
    sendJson(ctx.res, 200, binService.getRequest(binId(ctx), requestId(ctx)));
  });

  router.get('/api/bins/:binId/requests/:requestId/raw', (ctx) => {
    const body = binService.getRawBody(binId(ctx), requestId(ctx));
    ctx.res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': body.length,
      'Content-Disposition': `attachment; filename="request-${requestId(ctx)}.bin"`,
    });
    ctx.res.end(body);
  });

  router.delete('/api/bins/:binId/requests/:requestId', (ctx) => {
    binService.deleteRequest(binId(ctx), requestId(ctx));
    sendEmpty(ctx.res);
  });

  router.get('/api/bins/:binId/stream', ({ req, res, params }) => {
    const bin = binService.getBin(params.binId ?? '');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');

    const header = req.headers['last-event-id'];
    const lastEventId = Number.parseInt(Array.isArray(header) ? (header[0] ?? '') : (header ?? ''), 10) || 0;
    let lastSent = lastEventId;
    let replaying = true;
    const queued: LiveEvent[] = [];

    const deliver = (event: LiveEvent): void => {
      if (event.type === 'request') {
        if (event.data.id <= lastSent) return;
        lastSent = event.data.id;
        res.write(`id: ${event.data.id}\n`);
      }
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
    };

    const unsubscribe = liveHub.subscribe(bin.id, (event) => (replaying ? queued.push(event) : deliver(event)));
    if (lastEventId) {
      for (const summary of binService.missedSince(bin.id, lastEventId)) deliver({ type: 'request', data: summary });
    }
    replaying = false;
    queued.splice(0).forEach(deliver);
    liveHub.publish(bin.id, { type: 'viewers', data: { count: liveHub.viewers(bin.id) } });

    const ping = setInterval(() => res.write(': ping\n\n'), PING_EVERY_MS);
    req.on('close', () => {
      clearInterval(ping);
      unsubscribe();
      liveHub.publish(bin.id, { type: 'viewers', data: { count: liveHub.viewers(bin.id) } });
    });
  });
}
