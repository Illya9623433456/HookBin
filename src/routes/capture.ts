import { readBody } from '../http/body.ts';
import { sendEmpty, sendJson } from '../http/respond.ts';
import { clientIp, headerPairs } from '../http/request.ts';
import type { Context } from '../http/router.ts';
import type { BinService } from '../services/binService.ts';
import type { Config } from '../types.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-HookBin-Request-Id' };

export function captureHandler(binService: BinService, config: Config) {
  return async ({ req, res, params }: Context): Promise<void> => {
    const binId = params.binId ?? '';
    binService.ensureBin(binId);
    const { body, size, truncated } = await readBody(req, { limit: config.maxBodyBytes });

    const rawUrl = req.url ?? '/';
    const queryStart = rawUrl.indexOf('?');
    const rawPath = queryStart === -1 ? rawUrl : rawUrl.slice(0, queryStart);

    const summary = binService.capture(binId, {
      method: req.method ?? 'GET',
      path: rawPath.slice(`/h/${binId}`.length) || '/',
      query: queryStart === -1 ? '' : rawUrl.slice(queryStart + 1),
      headers: headerPairs(req.rawHeaders),
      contentType: req.headers['content-type'] ?? null,
      body: size > 0 ? body : null,
      size,
      truncated,
      ip: clientIp(req, config.trustProxy),
    });

    const headers = { ...CORS, 'X-HookBin-Request-Id': String(summary.id) };
    if (req.method === 'OPTIONS') {
      return sendEmpty(res, 204, {
        ...headers,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*',
        'Access-Control-Max-Age': '600',
      });
    }
    sendJson(res, 200, { ok: true, id: summary.id }, headers);
  };
}
