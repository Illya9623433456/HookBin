import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp, type TestApp } from './helpers.ts';

describe('Bins', () => {
  let app: TestApp;
  before(async () => {
    app = await startTestApp();
  });
  after(() => app.close());

  test('POST /api/bins creates a bin with a short random id and a public URL', async () => {
    const { status, body, headers } = await app.request('POST', '/api/bins');
    assert.equal(status, 201);
    assert.match(body.id, /^[a-z2-9]{8}$/);
    assert.equal(body.url, `${app.origin}/h/${body.id}`);
    assert.equal(headers.get('location'), `/api/bins/${body.id}`);
    assert.equal(body.totalRequests, 0);
  });

  test('every bin gets a different id', async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, () => app.createBin().then((b) => b.id)));
    assert.equal(new Set(ids).size, 20);
  });

  test('GET /api/bins/:id shows counters and limits, unknown bins return 404', async () => {
    const bin = await app.createBin();
    await app.send(bin.id, { body: 'a' });
    await app.send(bin.id, { body: 'b' });

    const { body } = await app.request('GET', `/api/bins/${bin.id}`);
    assert.equal(body.totalRequests, 2);
    assert.equal(body.storedRequests, 2);
    assert.equal(body.response, null);
    assert.deepEqual(body.limits, {
      maxBodyBytes: 512 * 1024,
      maxRequests: 100,
      ttlHours: 72,
      response: { maxHeaders: 20, maxBodyBytes: 64 * 1024, maxDelayMs: 10_000 },
    });

    assert.equal((await app.request('GET', '/api/bins/zzzzzzzz')).status, 404);
    assert.equal((await app.request('GET', '/api/bins/NOT-VALID')).status, 404);
  });

  test('bins without activity expire after the TTL', async () => {
    const old = await app.createBin();
    const in73Hours = Date.now() + 73 * 3_600_000;
    assert.ok(app.services.binService.removeExpiredBins(in73Hours) >= 1);
    assert.equal((await app.request('GET', `/api/bins/${old.id}`)).status, 404);

    const fresh = await app.createBin();
    const in71Hours = Date.now() + 71 * 3_600_000;
    assert.equal(app.services.binService.removeExpiredBins(in71Hours), 0);
    assert.equal((await app.request('GET', `/api/bins/${fresh.id}`)).status, 200);
  });
});
