import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppError } from './errors.ts';

export interface Context {
  req: IncomingMessage;
  res: ServerResponse;
  params: Record<string, string>;
  url: URL;
}

export type Handler = (ctx: Context) => void | Promise<void>;

interface Route {
  method: string;
  regex: RegExp;
  keys: string[];
  handler: Handler;
}

export type Match = { handler: Handler; params: Record<string, string> } | { allowed: string[] } | null;

function compile(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const wildcard = pattern.endsWith('/*');
  const segments = (wildcard ? pattern.slice(0, -2) : pattern).split('/').filter(Boolean);
  const source = segments
    .map((segment) => {
      if (!segment.startsWith(':')) return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
      keys.push(segment.slice(1));
      return '/([^/]+)';
    })
    .join('');
  return { regex: new RegExp(`^${source || '/'}${wildcard ? '(?:/.*)?' : '/?'}$`), keys };
}

export class Router {
  #routes: Route[] = [];

  on(method: string, pattern: string, handler: Handler): this {
    this.#routes.push({ method, handler, ...compile(pattern) });
    return this;
  }

  get(pattern: string, handler: Handler): this {
    return this.on('GET', pattern, handler);
  }

  post(pattern: string, handler: Handler): this {
    return this.on('POST', pattern, handler);
  }

  put(pattern: string, handler: Handler): this {
    return this.on('PUT', pattern, handler);
  }

  delete(pattern: string, handler: Handler): this {
    return this.on('DELETE', pattern, handler);
  }

  all(pattern: string, handler: Handler): this {
    return this.on('*', pattern, handler);
  }

  match(method: string, pathname: string): Match {
    const allowed = new Set<string>();
    for (const route of this.#routes) {
      const found = route.regex.exec(pathname);
      if (!found) continue;
      if (route.method !== '*' && route.method !== method && !(method === 'HEAD' && route.method === 'GET')) {
        allowed.add(route.method);
        continue;
      }
      const params: Record<string, string> = {};
      route.keys.forEach((key, index) => {
        try {
          params[key] = decodeURIComponent(found[index + 1] ?? '');
        } catch {
          throw new AppError('Malformed URL', 400);
        }
      });
      return { handler: route.handler, params };
    }
    return allowed.size ? { allowed: [...allowed] } : null;
  }
}
