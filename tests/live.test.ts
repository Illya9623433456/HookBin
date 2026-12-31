import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp, type TestApp } from './helpers.ts';

describe('Live stream (Server-Sent Events)', () => {
  let app: TestApp;
  before(async () => {
    app = await startTestApp();
  });
  after(() => app.close());

  test('the stream is an event-stream and pushes every captured request', async () => {
    const bin = await app.createBin();
    const stream = await app.openStream(bin.id);
    assert.equal(stream.response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.deepEqual((await stream.next('viewers')).data, { count: 1 });

    await app.send(bin.id, { path: '/payments', body: '{"amount":10}', headers: { 'Content-Type': 'application/json' } });
    const event = await stream.next('request');
    assert.equal(event.data.path, '/payments');
    assert.equal(event.id, String(event.data.id));
    stream.close();
  });

  test('deleting and clearing are pushed too', async () => {
    const bin = await app.createBin();
    await app.send(bin.id, { body: 'x' });
    const stream = await app.openStream(bin.id);
    const [summary] = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;

    await app.request('DELETE', `/api/bins/${bin.id}/requests/${summary.id}`);
    assert.deepEqual((await stream.next('deleted')).data, { id: summary.id });
    await app.request('DELETE', `/api/bins/${bin.id}/requests`);
    assert.equal((await stream.next('cleared')).type, 'cleared');
    stream.close();
  });

  test('after a reconnect with Last-Event-ID the missed requests are sent first', async () => {
    const bin = await app.createBin();
    await app.send(bin.id, { path: '/1' });
    const [first] = (await app.request('GET', `/api/bins/${bin.id}/requests`)).body;
    await app.send(bin.id, { path: '/2' });
    await app.send(bin.id, { path: '/3' });

    const stream = await app.openStream(bin.id, { lastEventId: first.id });
    assert.equal((await stream.next('request')).data.path, '/2');
    assert.equal((await stream.next('request')).data.path, '/3');
    stream.close();
  });

  test('every viewer gets the event and the viewer count follows connections', async () => {
    const bin = await app.createBin();
    const a = await app.openStream(bin.id);
    const b = await app.openStream(bin.id);
    assert.deepEqual((await a.next('viewers')).data, { count: 1 });
    assert.deepEqual((await a.next('viewers')).data, { count: 2 });

    await app.send(bin.id, { path: '/both' });
    assert.equal((await a.next('request')).data.path, '/both');
    assert.equal((await b.next('request')).data.path, '/both');

    b.close();
    assert.deepEqual((await a.next('viewers')).data, { count: 1 });
    a.close();
  });

  test('a stream for an unknown bin returns 404', async () => {
    assert.equal((await fetch(`${app.origin}/api/bins/zzzzzzzz/stream`)).status, 404);
  });
});
