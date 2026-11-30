import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { activeCuesAt, parseSubtitles } from '@canvas-stream-player/player';
import { labelSubtitles, subtitleLanguageName } from '../server/stremio.js';

function moduleUrl(path) {
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
}
const { clampSubtitleDelay, stepSubtitleDelay, formatSubtitleDelay, subtitleLookupPosition } = await import(moduleUrl('../src/subtitle-delay.ts'));
const { remotePlayback, idleRemotePlayback } = await import(moduleUrl('../src/remote-state.ts'));

test('subtitle delay steps in half seconds, stays within a minute and avoids floating-point drift', () => {
  let delay = 0;
  for (let i = 0; i < 7; i++) delay = stepSubtitleDelay(delay, -1);
  assert.equal(delay, -3.5);
  assert.equal(stepSubtitleDelay(59.8, 1), 60);
  assert.equal(clampSubtitleDelay(-90), -60);
  assert.equal(clampSubtitleDelay(Number.NaN), 0);
  assert.equal(Object.is(clampSubtitleDelay(-0.01), -0), false);
  assert.equal(formatSubtitleDelay(0), 'In sync');
  assert.equal(formatSubtitleDelay(1.5), '1.5 s later');
  assert.equal(formatSubtitleDelay(-2), '2.0 s earlier');
});

test('a delay moves which cue is visible: earlier subtitles fix captions that trail the speech', () => {
  const cues = parseSubtitles('1\n00:00:10,000 --> 00:00:12,000\nHello there\n\n2\n00:00:20,000 --> 00:00:22,000\nGoodbye\n', 'srt');
  // Without adjustment the first line shows at 10 s.
  assert.deepEqual(activeCuesAt(cues, subtitleLookupPosition(10.5, 0)).map(c => c.text), ['Hello there']);
  // Speech happens at 7 s, so show subtitles 3 s earlier.
  assert.deepEqual(activeCuesAt(cues, subtitleLookupPosition(7.5, -3)).map(c => c.text), ['Hello there']);
  assert.deepEqual(activeCuesAt(cues, subtitleLookupPosition(10.5, -3)).map(c => c.text), []);
  // A positive delay shows them later.
  assert.deepEqual(activeCuesAt(cues, subtitleLookupPosition(21.5, 1)).map(c => c.text), ['Goodbye']);
});

test('the screen reports its subtitle delay to the phone remote', () => {
  assert.equal(idleRemotePlayback.subtitleDelaySeconds, 0);
  const snapshot = { phase: 'playing', positionSeconds: 5, durationSeconds: 60, seekableStartSeconds: 0, seekableEndSeconds: 60, volume: 1, muted: false, isLive: false, playbackRate: 1, audioTracks: [], audioUnlocked: true, subtitleTracks: [{ id: 'a' }], selectedSubtitleTrackId: 'a' };
  assert.equal(remotePlayback(snapshot, false, false, false, false, -1.5).subtitleDelaySeconds, -1.5);
  assert.equal(remotePlayback(snapshot, false, false, false).subtitleDelaySeconds, 0);
});

test('subtitle entries get readable, numbered language labels', () => {
  assert.equal(subtitleLanguageName('eng'), 'English');
  assert.equal(subtitleLanguageName('pob'), 'Brazilian Portuguese');
  assert.equal(subtitleLanguageName(''), 'Subtitles');
  assert.equal(subtitleLanguageName('<b>x</b>'), 'x');
  assert.deepEqual(labelSubtitles([{ language: 'eng' }, { language: 'spa' }, { language: 'en' }, { language: 'eng' }]).map(t => t.label),
    ['English 1', 'Spanish', 'English 2', 'English 3']);
});
