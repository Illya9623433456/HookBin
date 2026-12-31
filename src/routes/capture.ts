import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { readBody } from '../http/body.ts';
import { sendEmpty, sendJson } from '../http/respond.ts';
import { clientIp, headerPairs } from '../http/request.ts';
import type { Context } from '../http/router.ts';
import type { BinService } from '../services/binService.ts';
import { allowsBody } from '../services/responseRules.ts';
import type { BinResponse, Config } from '../types.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-HookBin-Request-Id' };
const SANDBOX = "sandbox; default-src 'none'";

async function waitUnlessClosed(res: ServerResponse, ms: number): Promise<boolean> {
  if (ms <= 0) return true;
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once('close', abort);
  try {
    await sleep(ms, undefined, { signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    res.off('close', abort);
  }
}

function groupHeaders(headers: BinResponse['headers']): Map<string, { name: string; values: string[] }> {
  const grouped = new Map<string, { name: string; values: string[] }>();
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    const entry = grouped.get(key);
    if (entry && key !== 'content-type') entry.values.push(value);
    else grouped.set(key, { name, values: [value] });
  }
  return grouped;
}

async function sendCustom(req: IncomingMessage, res: ServerResponse, response: BinResponse, requestId: number): Promise<void> {
  if (!(await waitUnlessClosed(res, response.delayMs))) return;

  const body = allowsBody(response.status) ? Buffer.from(response.body) : Buffer.alloc(0);
  for (const [name, value] of Object.entries(CORS)) res.setHeader(name, value);
  if (body.length) res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  for (const { name, values } of groupHeaders(response.headers).values()) {
    res.setHeader(name, values.length === 1 ? (values[0] as string) : values);
  }
  res.setHeader('Content-Security-Policy', SANDBOX);
  res.setHeader('X-HookBin-Request-Id', String(requestId));
  if (allowsBody(response.status)) res.setHeader('Content-Length', body.length);

  res.writeHead(response.status);
  res.end(req.method === 'HEAD' ? undefined : body);
}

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

    const custom = binService.responseFor(binId);
    if (custom) return sendCustom(req, res, custom, summary.id);
    sendJson(res, 200, { ok: true, id: summary.id }, headers);
  };
}
