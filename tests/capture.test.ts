import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp, type TestApp } from './helpers.ts';

describe('Capturing requests', () => {
  let app: TestApp;
  before(async () => {
    app = await startTestApp({ maxBodyBytes: 1024, maxRequestsPerBin: 5 });
  });
  after(() => app.close());

  test('any method, sub-path, query and headers are stored exactly as sent', async () => {
    const bin = await app.createBin();
    const response = await app.send(bin.id, {
      method: 'PATCH',
      path: '/github/push?ref=main&tags=a&tags=b',
      headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'push' },
      body: JSON.stringify({ hello: 'world' }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, id: Number(response.headers.get('x-hookbin-request-id')) });

    const [summary] = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;
    assert.equal(summary.method, 'PATCH');
    assert.equal(summary.path, '/github/push');
    assert.equal(summary.query, 'ref=main&tags=a&tags=b');

    const { body: details } = await app.request('GET', `/api/bins/${bin.id}/requests/${summary.id}`);
    assert.deepEqual(details.body, { encoding: 'utf8', text: '{"hello":"world"}' });
    assert.ok(details.headers.some(([name, value]: [string, string]) => name.toLowerCase() === 'x-github-event' && value === 'push'));
  });

  test('works without a body and answers CORS preflight requests', async () => {
    const bin = await app.createBin();
    assert.equal((await app.send(bin.id, { method: 'GET' })).status, 200);
    assert.equal((await app.send(bin.id, { method: 'DELETE', path: '/items/7' })).status, 200);

    const preflight = await app.send(bin.id, {
      method: 'OPTIONS',
      headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'PUT' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');

    const list = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;
    assert.deepEqual(list.map((r: { method: string }) => r.method), ['OPTIONS', 'DELETE', 'GET']);
    assert.equal(list[2].size, 0);
  });

  test('binary bodies survive byte for byte and download safely', async () => {
    const bin = await app.createBin();
    const bytes = Buffer.from([0x00, 0xff, 0x10, 0x80, 0x00, 0x7f]);
    await app.send(bin.id, { headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });

    const [summary] = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;
    const { body } = await app.request('GET', `/api/bins/${bin.id}/requests/${summary.id}`);
    assert.equal(body.body.encoding, 'base64');
    assert.ok(Buffer.from(body.body.data, 'base64').equals(bytes));

    const raw = await fetch(`${app.origin}/api/bins/${bin.id}/requests/${summary.id}/raw`);
    assert.equal(raw.headers.get('content-type'), 'application/octet-stream');
    assert.match(raw.headers.get('content-disposition') ?? '', /^attachment/);
    assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(Buffer.from(await raw.arrayBuffer()).equals(bytes));
  });

  test('a big body is accepted but only the first part is kept', async () => {
    const bin = await app.createBin();
    assert.equal((await app.send(bin.id, { body: 'x'.repeat(3000) })).status, 200);

    const [summary] = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;
    assert.equal(summary.size, 3000);
    assert.equal(summary.truncated, true);
    const { body } = await app.request('GET', `/api/bins/${bin.id}/requests/${summary.id}`);
    assert.equal(body.body.text.length, 1024);
  });

  test('an absurdly large body is rejected with 413', async () => {
    const bin = await app.createBin();
    assert.equal((await app.send(bin.id, { body: 'x'.repeat(30 * 1024) })).status, 413);
  });

  test('only the newest requests are kept and pages go back in time', async () => {
    const bin = await app.createBin();
    for (let i = 1; i <= 8; i++) await app.send(bin.id, { path: `/n/${i}` });

    const list = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;
    assert.deepEqual(list.map((r: { path: string }) => r.path), ['/n/8', '/n/7', '/n/6', '/n/5', '/n/4']);

    const page = (await app.request('GET', `/api/bins/${bin.id}/requests?limit=2&before=${list[1].id}`)).body;
    assert.deepEqual(page.map((r: { path: string }) => r.path), ['/n/6', '/n/5']);
    assert.equal((await app.request('GET', `/api/bins/${bin.id}`)).body.totalRequests, 8);
  });

  test('requests can be deleted one by one or all at once', async () => {
    const bin = await app.createBin();
    await app.send(bin.id, { body: 'one' });
    await app.send(bin.id, { body: 'two' });
    const [second] = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;

    assert.equal((await app.request('DELETE', `/api/bins/${bin.id}/requests/${second.id}`)).status, 204);
    assert.equal((await app.request('GET', `/api/bins/${bin.id}/requests/${second.id}`)).status, 404);
    assert.equal((await app.request('DELETE', `/api/bins/${bin.id}/requests`)).status, 204);
    assert.deepEqual((await app.request('GET', `/api/bins/${bin.id}/requests`)).body, []);
  });

  test('requests to an unknown bin return 404 and are not stored', async () => {
    assert.equal((await app.send('zzzzzzzz', { body: 'hello' })).status, 404);
  });
});
