import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Input, BufferSource, ALL_FORMATS, EncodedPacketSink } from 'mediabunny';
import { convertedAudioLayout, createAudioConverter, FRAME_BYTES } from '../server/audio-conversion.js';

let available = true;
try { available = /\blibmp3lame\b/.test(execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' })); } catch { available = false; }
const options = { skip: available ? false : 'FFmpeg with libmp3lame is not installed' };

// A 20 s H.264 file with E-AC-3 (English) and AC-3 (Japanese) audio. The English
// track beeps for 50 ms at the start of every second, to measure alignment.
const dir = mkdtempSync(path.join(tmpdir(), 'tesplay-audio-'));
const file = path.join(dir, 'dolby.mkv');
if (available) execFileSync('ffmpeg', ['-v', 'error', '-y',
  '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25',
  '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,1),0.05),sin(2*PI*1000*t),0)|if(lt(mod(t,1),0.05),sin(2*PI*1000*t),0)':s=48000",
  '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*330*t)':s=48000:c=stereo",
  '-t', '20', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25',
  '-c:a:0', 'eac3', '-c:a:1', 'ac3', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=English DD+', '-metadata:s:a:1', 'language=jpn', file]);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const collect = async (converter, start, end) => {
  const parts = [];
  await converter.stream(start, end, async chunk => parts.push(Buffer.from(chunk)), new AbortController().signal);
  return Buffer.concat(parts);
};
// Beep onsets, in ms from the nearest whole second, for PCM starting at `t0` seconds.
const onsets = (pcm, t0) => {
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2), found = [];
  for (let i = 0, last = -1e9; i < samples.length; i++) {
    if (Math.abs(samples[i]) <= 3000) continue;
    if (i - last > 24000) { const t = t0 + i / 48000; found.push((t - Math.round(t)) * 1000); }
    last = i;
  }
  return found;
};
const decode = (bytes, format) => execFileSync('ffmpeg', ['-v', 'error', ...(format ? ['-f', format] : []), '-i', 'pipe:0', '-ac', '1', '-f', 's16le', 'pipe:1'], { input: bytes, maxBuffer: 64 << 20 });

test('the converted file is a seekable MP4 whose length and frame positions are known up front', options, async () => {
  const layout = convertedAudioLayout(20);
  const converter = createAudioConverter({ ffmpeg: 'ffmpeg', input: file, network: false, ordinal: 0, ...layout });
  try {
    const whole = await collect(converter, 0, converter.size - 1);
    assert.equal(whole.length, converter.size);
    for (let offset = layout.header.length; offset < whole.length; offset += FRAME_BYTES)
      assert.equal(whole[offset], 0xff, `frame at ${offset} starts with an MP3 sync word`);
    const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(whole) });
    const [track] = await input.getAudioTracks();
    assert.equal(await track.getCodec(), 'mp3');
    assert.ok(Math.abs(await input.computeDuration() - 20) < 0.05);
    const packet = await new EncodedPacketSink(track).getPacket(12.3);
    assert.ok(Math.abs(packet.timestamp - 12.3) < 0.025, 'seeking resolves to the right frame without scanning');
  } finally { converter.close(); }
});

test('converted audio stays in sync with the original track after seeking', options, async () => {
  const reference = onsets(execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-f', 's16le', 'pipe:1'], { maxBuffer: 64 << 20 }), 0);
  const layout = convertedAudioLayout(20);
  // 10.2 s and 14.4 s: each starts a new conversion, in silence between beeps (a start inside a
  // beep would count its remainder as an early onset).
  for (const frame of [425, 600]) {
    const converter = createAudioConverter({ ffmpeg: 'ffmpeg', input: file, network: false, ordinal: 0, ...layout });
    try {
      const from = layout.header.length + frame * FRAME_BYTES;
      const measured = onsets(decode(await collect(converter, from, from + FRAME_BYTES * 150 - 1), 'mp3'), frame * 0.024);
      assert.ok(measured.length >= 3);
      // FFmpeg's own seeking in AC-3 audio varies by a few ms; lip-sync errors become noticeable around 40 ms.
      for (const value of measured) assert.ok(Math.abs(value - reference[0]) < 10, `beep within 10 ms of the original (${value.toFixed(1)} vs ${reference[0].toFixed(1)})`);
    } finally { converter.close(); }
  }
});

test('audio that ends before the promised length is completed with silent frames', options, async () => {
  const layout = convertedAudioLayout(25); // five seconds longer than the source
  const converter = createAudioConverter({ ffmpeg: 'ffmpeg', input: file, network: false, ordinal: 1, ...layout });
  try {
    const from = layout.header.length + 900 * FRAME_BYTES; // 21.6 s, past the end of the audio
    const tail = await collect(converter, from, converter.size - 1);
    assert.equal(tail.length, converter.size - from);
    assert.ok(onsets(decode(tail, 'mp3'), 0).length === 0);
  } finally { converter.close(); }
});

test('the conversion endpoint lists tracks, serves byte ranges through the loopback bridge and stops on release', options, async t => {
  const source = readFileSync(file);
  const provider = http.createServer((req, res) => {
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = match ? Number(match[1]) : 0, end = match && match[2] ? Number(match[2]) : source.length - 1;
    res.writeHead(match ? 206 : 200, { 'Content-Type': 'video/x-matroska', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...(match ? { 'Content-Range': `bytes ${start}-${end}/${source.length}` } : {}) });
    if (req.method === 'HEAD') return res.end();
    res.end(source.subarray(start, end + 1));
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const original = http.request;
  // Route the provider's documentation address to the local fixture; the bridge's own loopback server is untouched.
  http.request = (url, opts, callback) => String(url).includes('203.0.113.30') ? original(new URL(`http://127.0.0.1:${provider.address().port}${url.pathname}`), { ...opts, agent: false, lookup: undefined }, callback) : original(url, opts, callback);
  const { default: express } = await import('express');
  const { createMediaService } = await import('../server/media.js');
  const service = createMediaService({ getProfileId: () => 'profile', getConnection: () => null });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'viewer' }; next(); });
  app.get('/api/media/:token', service.handler);
  app.delete('/api/media/:token', service.releaseHandler);
  app.post('/api/media/:token/audio-conversion', service.audioConversionHandler);
  app.use((e, _req, res, _next) => res.status(e.status || 500).json({ error: e.message }));
  const viewer = app.listen(0, '127.0.0.1');
  await new Promise(resolve => viewer.once('listening', resolve));
  t.after(async () => {
    http.request = original;
    provider.closeAllConnections(); viewer.closeAllConnections();
    await Promise.all([new Promise(r => provider.close(r)), new Promise(r => viewer.close(r))]);
  });
  const base = `http://127.0.0.1:${viewer.address().port}`;
  const video = service.register({ user: { id: 'viewer' } }, null, { url: 'http://203.0.113.30/film.mkv', kind: 'video' });
  const post = (body) => fetch(base + video + '/audio-conversion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  assert.equal((await post({ track: 99 })).status, 400);
  const created = await post({ track: 1 });
  assert.equal(created.status, 200);
  const result = await created.json();
  assert.equal(result.selectedAudioTrackId, 'file-audio-2');
  assert.deepEqual(result.audioTracks.map(track => [track.id, track.label, track.language]), [['file-audio-1', 'English DD+', 'eng'], ['file-audio-2', 'Japanese', 'jpn']]);

  const head = await fetch(base + result.audioUrl, { method: 'HEAD' });
  const size = Number(head.headers.get('content-length'));
  assert.equal(head.headers.get('content-type'), 'audio/mp4');
  const range = await fetch(base + result.audioUrl, { headers: { Range: `bytes=${size - FRAME_BYTES * 40}-` } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes ${size - FRAME_BYTES * 40}-${size - 1}/${size}`);
  const bytes = Buffer.from(await range.arrayBuffer());
  assert.equal(bytes.length, FRAME_BYTES * 40);
  assert.equal(bytes[0], 0xff);

  assert.equal((await fetch(base + result.audioUrl, { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(base + result.audioUrl)).status, 404);
  // Playlists cannot be converted this way.
  const playlist = service.register({ user: { id: 'viewer' } }, null, { url: 'http://203.0.113.30/live.m3u8', kind: 'hls' });
  assert.equal((await fetch(base + playlist + '/audio-conversion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 400);
});
