import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { request as rawRequest } from 'node:http';
import { Router } from '../src/http/router.ts';
import { startTestApp, type TestApp } from './helpers.ts';

function rawGet(origin: string, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(origin);
    rawRequest({ hostname, port, path, method: 'GET' }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    })
      .on('error', reject)
      .end();
  });
}

describe('Router', () => {
  const noop = () => {};

  test('matches params and decodes them', () => {
    const router = new Router().get('/api/bins/:binId/requests/:requestId', noop);
    const match = router.match('GET', '/api/bins/abc/requests/42');
    assert.ok(match && 'params' in match);
    assert.deepEqual(match.params, { binId: 'abc', requestId: '42' });
  });

  test('a trailing wildcard matches the bare prefix and any sub-path', () => {
    const router = new Router().all('/h/:binId/*', noop);
    for (const path of ['/h/abc', '/h/abc/', '/h/abc/github/push']) {
      const match = router.match('PATCH', path);
      assert.ok(match && 'params' in match, path);
    }
    assert.equal(router.match('GET', '/h'), null);
  });

  test('a known path with the wrong method reports the allowed methods', () => {
    const router = new Router().get('/api/x', noop).delete('/api/x', noop);
    assert.deepEqual(router.match('PUT', '/api/x'), { allowed: ['GET', 'DELETE'] });
  });
});

describe('HTTP layer', () => {
  let app: TestApp;
  before(async () => {
    app = await startTestApp();
  });
  after(() => app.close());

  test('pages are served with a strict Content-Security-Policy', async () => {
    const response = await fetch(`${app.origin}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html/);
    assert.match(response.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  });

  test('/b/:id serves the bin page and an ETag gives 304 on the next visit', async () => {
    const first = await fetch(`${app.origin}/b/abcdefgh`);
    assert.equal(first.status, 200);
    const etag = first.headers.get('etag') ?? '';
    const second = await fetch(`${app.origin}/b/abcdefgh`, { headers: { 'If-None-Match': etag } });
    assert.equal(second.status, 304);
  });

  test('path traversal outside the public folder is impossible', async () => {
    assert.equal(await rawGet(app.origin, '/../package.json'), 404);
    assert.equal(await rawGet(app.origin, '/%2e%2e/package.json'), 404);
    assert.equal(await rawGet(app.origin, '/..%2fsrc%2fserver.ts'), 404);
  });

  test('unknown API routes return JSON 404, wrong methods 405 with Allow', async () => {
    const missing = await app.request('GET', '/api/nope');
    assert.equal(missing.status, 404);
    assert.match(missing.body.error.message, /not found/);

    const wrong = await app.request('PUT', '/api/bins');
    assert.equal(wrong.status, 405);
    assert.equal(wrong.headers.get('allow'), 'POST');
  });
});
