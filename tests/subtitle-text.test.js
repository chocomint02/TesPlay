import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { decodeSubtitleBytes, legacyEncoding, repairMojibake, subtitleText } from '../server/subtitle-text.js';

const asWindows1252 = text => new TextDecoder('windows-1252').decode(Buffer.from(text, 'utf8'));
const sample = 'I don’t know — it’s “fine”. Café, naïve, ♪ music ♪ … €5';

test('text that was converted twice, or three times, is restored', () => {
  assert.equal(repairMojibake(asWindows1252(sample)), sample);
  assert.equal(repairMojibake(asWindows1252(asWindows1252(sample))), sample);
});

test('genuine accented text and punctuation are never rewritten', () => {
  for (const real of ['Weiß… Gruß… Straße“ heiß…', 'SÃO PAULO, Ñandú, Ø…', '¿Qué? ¡Sí! Â¿?', 'Plain ASCII line', sample])
    assert.equal(repairMojibake(real), real);
  // A single coincidental pair is left alone; garbled files repeat the pattern.
  assert.equal(repairMojibake('Only one â€™ here'), 'Only one â€™ here');
});

test('files in older encodings are decoded using the subtitle language', () => {
  assert.equal(decodeSubtitleBytes(Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x92]), 'eng'), 'Café ’');
  assert.equal(decodeSubtitleBytes(Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), 'rus'), 'Привет');
  assert.equal(decodeSubtitleBytes(Buffer.from([0x50, 0xf8, 0xed, 0x9a, 0x74, 0xec]), 'cze'), 'Příště');
  assert.equal(decodeSubtitleBytes(Buffer.from([0xc4, 0xe3, 0xba, 0xc3]), 'chi'), '你好');
  assert.equal(legacyEncoding('pt-BR'), 'windows-1252');
  assert.equal(legacyEncoding(undefined), 'windows-1252');
});

test('UTF-8 and UTF-16 files are read correctly, with or without a byte-order mark', () => {
  assert.equal(decodeSubtitleBytes(Buffer.from(sample)), sample);
  assert.equal(decodeSubtitleBytes(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Ça va')])), 'Ça va');
  assert.equal(decodeSubtitleBytes(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sample, 'utf16le')])), sample);
  const be = Buffer.from(sample, 'utf16le').swap16();
  assert.equal(decodeSubtitleBytes(Buffer.concat([Buffer.from([0xfe, 0xff]), be])), sample);
  const cue = '1\n00:00:01,000 --> 00:00:02,000\nHéllo there\n';
  assert.equal(decodeSubtitleBytes(Buffer.from(cue, 'utf16le')), cue);
});

test('the subtitle route serves repaired WebVTT for garbled and legacy-encoded files', async t => {
  const files = {
    '/garbled.srt': Buffer.from(`1\n00:00:01,000 --> 00:00:03,000\n${asWindows1252(sample)}\n`, 'utf8'),
    '/russian.srt': Buffer.concat([Buffer.from('1\n00:00:01,000 --> 00:00:03,000\n'), Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), Buffer.from('\n')]),
  };
  const provider = http.createServer((req, res) => {
    const body = files[req.url];
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/x-subrip', 'Content-Length': body?.length || 0 });
    res.end(body);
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
  const viewer = app.listen(0, '127.0.0.1');
  await new Promise(resolve => viewer.once('listening', resolve));
  t.after(async () => {
    http.request = original;
    provider.closeAllConnections(); viewer.closeAllConnections();
    await Promise.all([new Promise(r => provider.close(r)), new Promise(r => viewer.close(r))]);
  });
  const fetchSubtitle = async (path, language) => {
    const url = service.register({ user: { id: 'viewer' } }, null, { url: `http://203.0.113.40${path}`, kind: 'subtitle', language });
    const response = await fetch(`http://127.0.0.1:${viewer.address().port}${url}`);
    assert.equal(response.headers.get('content-type'), 'text/vtt; charset=utf-8');
    return response.text();
  };
  assert.equal(await fetchSubtitle('/garbled.srt', 'eng'), `WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n${sample}\n`);
  assert.match(await fetchSubtitle('/russian.srt', 'rus'), /\nПривет\n/);
});

test('subtitleText decodes then repairs in one step', () => {
  assert.equal(subtitleText(Buffer.from(asWindows1252(sample)), 'eng'), sample);
});
