import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, createServices, type Services } from '../src/app.ts';
import { openDatabase } from '../src/db/database.ts';
import type { Config } from '../src/types.ts';

process.env.NODE_ENV = 'test';

const DEFAULTS: Config = {
  port: 0,
  dbFile: ':memory:',
  maxBodyBytes: 512 * 1024,
  maxRequestsPerBin: 100,
  binTtlHours: 72,
  trustProxy: false,
};

export interface StreamEvent {
  type: string;
  id: string | null;
  data: any;
}

export interface TestResponse {
  status: number;
  headers: Headers;
  body: any;
}

export async function startTestApp(overrides: Partial<Config> = {}) {
  const config = { ...DEFAULTS, ...overrides };
  const db = openDatabase(':memory:');
  const services: Services = createServices(db, config);
  const server: Server = createServer(createApp(services, config));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function request(method: string, path: string, { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {}): Promise<TestResponse> {
    const response = await fetch(origin + path, {
      method,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}
    return { status: response.status, headers: response.headers, body: parsed };
  }

  async function createBin(): Promise<{ id: string; url: string }> {
    return (await request('POST', '/api/bins')).body;
  }

  function send(binId: string, { method = 'POST', path = '', body, headers = {} }: { method?: string; path?: string; body?: string | Buffer; headers?: Record<string, string> } = {}) {
    const payload = typeof body === 'string' || body === undefined ? body : new Uint8Array(body);
    return fetch(`${origin}/h/${binId}${path}`, { method, headers, ...(payload !== undefined && { body: payload }) });
  }

  async function openStream(binId: string, { lastEventId }: { lastEventId?: number } = {}) {
    const controller = new AbortController();
    const response = await fetch(`${origin}/api/bins/${binId}/stream`, {
      headers: lastEventId ? { 'Last-Event-ID': String(lastEventId) } : {},
      signal: controller.signal,
    });
    const events: StreamEvent[] = [];
    const waiters: Array<() => void> = [];

    if (response.body) {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            let index: number;
            while ((index = buffer.indexOf('\n\n')) !== -1) {
              const block = buffer.slice(0, index);
              buffer = buffer.slice(index + 2);
              const event: StreamEvent = { type: 'message', id: null, data: null };
              for (const line of block.split('\n')) {
                if (line.startsWith('event: ')) event.type = line.slice(7);
                else if (line.startsWith('id: ')) event.id = line.slice(4);
                else if (line.startsWith('data: ')) event.data = JSON.parse(line.slice(6));
              }
              if (event.data === null) continue;
              events.push(event);
              waiters.splice(0).forEach((wake) => wake());
            }
          }
        } catch {}
      })();
    }

    async function next(type?: string): Promise<StreamEvent> {
      for (;;) {
        const index = events.findIndex((e) => !type || e.type === type);
        if (index !== -1) return events.splice(index, 1)[0] as StreamEvent;
        await Promise.race([
          new Promise<void>((resolve) => waiters.push(resolve)),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`No "${type}" event within 2 s`)), 2000)),
        ]);
      }
    }

    return { response, next, close: () => controller.abort() };
  }

  function close(): Promise<void> {
    return new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => {
        db.close();
        resolve();
      });
    });
  }

  return { origin, services, request, createBin, send, openStream, close };
}

export type TestApp = Awaited<ReturnType<typeof startTestApp>>;
