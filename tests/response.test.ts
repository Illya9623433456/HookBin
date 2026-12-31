import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp, type TestApp } from './helpers.ts';

describe('Custom bin response', () => {
  let app: TestApp;
  before(async () => {
    app = await startTestApp();
  });
  after(() => app.close());

  const setResponse = (binId: string, body: unknown) => app.request('PUT', `/api/bins/${binId}/response`, { body });

  test('a bin answers with the configured status, headers and body', async () => {
    const bin = await app.createBin();
    const saved = await setResponse(bin.id, {
      status: 202,
      headers: [['Content-Type', 'application/json'], ['X-Custom', 'one'], ['X-Custom', 'two']],
      body: '{"received":true}',
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.status, 202);
    assert.equal(saved.body.delayMs, 0);

    const response = await app.send(bin.id, { path: '/stripe', body: 'type=charge.succeeded' });
    assert.equal(response.status, 202);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('x-custom'), 'one, two');
    assert.equal(response.headers.get('content-security-policy'), "sandbox; default-src 'none'");
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal(await response.text(), '{"received":true}');

    const id = Number(response.headers.get('x-hookbin-request-id'));
    const { body: details } = await app.request('GET', `/api/bins/${bin.id}/requests/${id}`);
    assert.equal(details.path, '/stripe');
  });

  test('a body without Content-Type is sent as plain text and HEAD gets no body', async () => {
    const bin = await app.createBin();
    await setResponse(bin.id, { status: 500, body: 'boom' });

    const response = await app.send(bin.id);
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await response.text(), 'boom');

    const head = await app.send(bin.id, { method: 'HEAD' });
    assert.equal(head.status, 500);
    assert.equal(head.headers.get('content-length'), '4');
    assert.equal(await head.text(), '');
  });

  test('the delay holds the response, but the request shows up live straight away', async () => {
    const bin = await app.createBin();
    await setResponse(bin.id, { status: 200, body: 'late', delayMs: 400 });
    const stream = await app.openStream(bin.id);

    const started = performance.now();
    const pending = app.send(bin.id, { path: '/slow' });
    const event = await stream.next('request');
    assert.equal(event.data.path, '/slow');
    assert.ok(performance.now() - started < 300, 'request event should arrive before the delay ends');

    const response = await pending;
    assert.ok(performance.now() - started >= 380, 'response should wait for the delay');
    assert.equal(await response.text(), 'late');
    stream.close();
  });

  test('preflight requests are still answered automatically', async () => {
    const bin = await app.createBin();
    await setResponse(bin.id, { status: 503, body: 'down', delayMs: 2000 });
    const started = performance.now();
    const preflight = await app.send(bin.id, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'PUT' } });
    assert.equal(preflight.status, 204);
    assert.ok(performance.now() - started < 1000);
  });

  test('viewers get the new response over SSE, and DELETE resets to the default', async () => {
    const bin = await app.createBin();
    const stream = await app.openStream(bin.id);

    await setResponse(bin.id, { status: 418, body: "I'm a teapot" });
    const updated = await stream.next('response');
    assert.equal(updated.data.response.status, 418);
    assert.equal((await app.request('GET', `/api/bins/${bin.id}`)).body.response.status, 418);

    assert.equal((await app.request('DELETE', `/api/bins/${bin.id}/response`)).status, 204);
    assert.equal((await stream.next('response')).data.response, null);
    stream.close();

    const response = await app.send(bin.id);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, id: Number(response.headers.get('x-hookbin-request-id')) });
  });

  test('invalid settings are rejected with field errors', async () => {
    const bin = await app.createBin();
    const cases: Array<[unknown, string]> = [
      [{ status: 99 }, 'status'],
      [{ status: 600 }, 'status'],
      [{ status: '200' }, 'status'],
      [{ delayMs: 10_001 }, 'delayMs'],
      [{ delayMs: 1.5 }, 'delayMs'],
      [{ body: 'x'.repeat(64 * 1024 + 1) }, 'body'],
      [{ status: 204, body: 'not allowed' }, 'body'],
      [{ headers: [['Set-Cookie', 'session=1']] }, 'headers[0]'],
      [{ headers: [['Content-Length', '1']] }, 'headers[0]'],
      [{ headers: [['X-Ok', 'fine'], ['Bad Name', 'x']] }, 'headers[1]'],
      [{ headers: [['X-Split', 'a\r\nInjected: yes']] }, 'headers[0]'],
      [{ headers: Array.from({ length: 21 }, (_, i) => [`X-${i}`, 'v']) }, 'headers'],
      [[], 'body'],
    ];
    for (const [input, field] of cases) {
      const response = await setResponse(bin.id, input);
      assert.equal(response.status, 400, JSON.stringify(input).slice(0, 80));
      assert.ok(response.body.error.details.some((d: { field: string }) => d.field === field), `expected an error for ${field}`);
    }

    const broken = await app.request('PUT', `/api/bins/${bin.id}/response`, {
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(broken.status, 400);
    assert.equal((await app.request('GET', `/api/bins/${bin.id}`)).body.response, null);
  });

  test('unknown bins return 404', async () => {
    assert.equal((await setResponse('zzzzzzzz', { status: 200 })).status, 404);
    assert.equal((await app.request('DELETE', '/api/bins/zzzzzzzz/response')).status, 404);
  });
});
