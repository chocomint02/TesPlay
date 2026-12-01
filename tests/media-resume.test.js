import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MEDIA_RESUME_ATTEMPTS } from '../server/media.js';

const FILE = Buffer.from(Array.from({ length: 512 * 1024 }, (_, i) => (i * 7 + (i >> 9)) & 255));

// A provider that serves FILE with byte ranges. `plan` decides, per request,
// how many body bytes to send before dropping the connection (undefined = all).
async function harness(t, { plan = [], ranges = true, etags = () => '"v1"' } = {}) {
  const requests = [];
  const provider = http.createServer((req, res) => {
    const index = requests.length;
    requests.push(req.headers.range || null);
    const match = ranges && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : FILE.length - 1;
    const body = FILE.subarray(start, end + 1);
    res.writeHead(match ? 206 : 200, {
      'Content-Type': 'video/mp4', 'Content-Length': body.length, 'Accept-Ranges': ranges ? 'bytes' : 'none', ETag: etags(index),
      ...(match ? { 'Content-Range': `bytes ${start}-${end}/${FILE.length}` } : {}),
    });
    const dropAfter = plan[index];
    if (dropAfter === undefined) return res.end(body);
    // Send part of the promised body, then cut the connection like a flaky provider.
    res.write(body.subarray(0, dropAfter), () => res.socket.destroy());
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const original = http.request;
  http.request = (url, options, callback) => original(new URL(`http://127.0.0.1:${provider.address().port}${url.pathname}`), { ...options, agent: false, lookup: undefined }, callback);
  const { default: express } = await import('express');
  const { createMediaService } = await import('../server/media.js');
  const service = createMediaService({ getProfileId: () => 'profile', getConnection: () => null });
  const app = express();
  app.use((req, _res, next) => { req.user = { id: 'viewer' }; next(); });
  app.get('/api/media/:token', service.handler);
  app.use((e, _req, res, _next) => res.status(e.status || 500).end());
  const viewer = app.listen(0, '127.0.0.1');
  await new Promise(resolve => viewer.once('listening', resolve));
  t.after(async () => {
    http.request = original;
    provider.closeAllConnections(); viewer.closeAllConnections();
    await Promise.all([new Promise(r => provider.close(r)), new Promise(r => viewer.close(r))]);
  });
  const url = `http://127.0.0.1:${viewer.address().port}` + service.register({ user: { id: 'viewer' } }, null, { url: 'http://203.0.113.20/movie.mp4', kind: 'video' });
  return { url, requests };
}

test('a provider that drops a full-file download is resumed from the exact byte, twice', async t => {
  const { url, requests } = await harness(t, { plan: [100_000, 50_000] });
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(Number(response.headers.get('content-length')), FILE.length);
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(FILE), 'the player receives the file byte for byte');
  assert.deepEqual(requests, [null, `bytes=100000-${FILE.length - 1}`, `bytes=150000-${FILE.length - 1}`]);
});

test("a dropped range request continues within the player's requested range", async t => {
  const { url, requests } = await harness(t, { plan: [10_000] });
  const response = await fetch(url, { headers: { Range: 'bytes=4096-204799' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), `bytes 4096-204799/${FILE.length}`);
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(FILE.subarray(4096, 204800)));
  assert.deepEqual(requests, ['bytes=4096-204799', 'bytes=14096-204799']);
});

test('a provider without byte ranges is not spliced: the response ends as before', async t => {
  const { url, requests } = await harness(t, { plan: [80_000, 80_000], ranges: false });
  const response = await fetch(url);
  await assert.rejects(response.arrayBuffer());
  // One reconnect is attempted; its full-file reply cannot continue at byte 80000, so it stops.
  assert.equal(requests.length, 2);
});

test('a file that changed on the provider is not spliced onto the old one', async t => {
  const { url, requests } = await harness(t, { plan: [60_000], etags: index => (index ? '"v2"' : '"v1"') });
  await assert.rejects((await fetch(url)).arrayBuffer());
  assert.equal(requests.length, 2);
});

test('a provider that keeps failing without sending data is given up on after a bounded number of reconnects', async t => {
  const { url, requests } = await harness(t, { plan: [20_000, ...Array(MEDIA_RESUME_ATTEMPTS).fill(0)] });
  await assert.rejects((await fetch(url)).arrayBuffer());
  assert.equal(requests.length, 1 + MEDIA_RESUME_ATTEMPTS);
});

test('progress resets the reconnect budget, so a long stream survives many separate drops', async t => {
  const drops = Array(MEDIA_RESUME_ATTEMPTS + 2).fill(30_000);
  const { url, requests } = await harness(t, { plan: drops });
  assert.ok(Buffer.from(await (await fetch(url)).arrayBuffer()).equals(FILE));
  assert.equal(requests.length, drops.length + 1);
});

test('when the player leaves during a reconnect wait, no further provider requests are made', async t => {
  const { url, requests } = await harness(t, { plan: [40_000, 40_000] });
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal });
  const reader = response.body.getReader();
  let received = 0;
  while (received < 40_000) received += (await reader.read()).value.length;
  controller.abort();
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(requests.length, 1);
});
