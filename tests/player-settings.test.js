import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';
import { defaultPlayerPreferences, readExtendedPlayerPreferences, validatePlayerPreferences } from '../server/player-preferences.js';

test('player settings validate each control, merge subtitle style changes and survive a restart', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'tesplay-player-settings-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let store = createStore({ dataDir });
  const user = store.createOwner({ name: 'Viewer', username: 'viewer', passwordHash: 'fixture' }), profile = store.profiles(user.id)[0];
  assert.deepEqual(store.playerPreferences(user.id, profile.id), defaultPlayerPreferences);
  store.savePlayerPreferences(user.id, profile.id, { subtitleStyle: { size: 140, textColor: '#ffd400' }, holdToSpeedRate: 3, streamAutoPlay: 'regex', streamAutoPlayRegex: '1080p|2160p' });
  store.savePlayerPreferences(user.id, profile.id, { subtitleStyle: { backgroundOpacity: 60 }, secondarySubtitleLanguage: 'nl' });
  const expected = { ...defaultPlayerPreferences, subtitleStyle: { ...defaultPlayerPreferences.subtitleStyle, size: 140, textColor: '#ffd400', backgroundOpacity: 60 }, holdToSpeedRate: 3, streamAutoPlay: 'regex', streamAutoPlayRegex: '1080p|2160p', secondarySubtitleLanguage: 'nl' };
  assert.deepEqual(store.playerPreferences(user.id, profile.id), expected);
  store.close();
  store = createStore({ dataDir });
  try { assert.deepEqual(store.playerPreferences(user.id, profile.id), expected); } finally { store.close(); }
  for (const invalid of [
    { subtitleStyle: { size: 400 } }, { subtitleStyle: { textColor: 'red' } }, { subtitleStyle: { unknown: 1 } }, { subtitleStyle: [] },
    { resizeMode: 'zoom' }, { holdToSpeedRate: 10 }, { doubleTapSeek: 7 }, { holdToSpeed: 'yes' },
    { streamAutoPlay: 'random' }, { streamAutoPlayRegex: '(' }, { streamAutoPlayRegex: 'x'.repeat(201) },
    { nextEpisodeMode: 'credits' }, { nextEpisodePercent: 20 }, { nextEpisodeMinutes: 60 }, { secondaryAudioLanguage: 'not a language' },
  ]) assert.throws(() => validatePlayerPreferences(invalid), { status: 400 }, JSON.stringify(invalid));
});

test('saved player settings from another version fall back field by field', () => {
  const value = readExtendedPlayerPreferences(JSON.stringify({ holdToSpeedRate: 99, doubleTapSeek: 15, subtitleStyle: { size: 120 }, removed: true }));
  assert.equal(value.holdToSpeedRate, defaultPlayerPreferences.holdToSpeedRate);
  assert.equal(value.doubleTapSeek, 15);
  assert.deepEqual(value.subtitleStyle, { ...defaultPlayerPreferences.subtitleStyle, size: 120 });
  assert.equal('removed' in value, false);
  assert.deepEqual(readExtendedPlayerPreferences('not json').resizeMode, 'fit');
});

import { readFileSync } from 'node:fs';
import ts from 'typescript';
const typesUrl = 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(readFileSync(new URL('../src/types.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText).toString('base64');
const client = await import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(readFileSync(new URL('../src/player-preferences.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText.replaceAll("'./types'", `'${typesUrl}'`)).toString('base64'));

test('client and server agree on player defaults', () => {
  assert.deepEqual(client.defaultPlayerPreferences, defaultPlayerPreferences);
  assert.deepEqual(client.withPlayerDefaults({ subtitleStyle: { size: 150 } }).subtitleStyle, { ...defaultPlayerPreferences.subtitleStyle, size: 150 });
});

test('fallback languages apply only when the first choice is missing', () => {
  const tracks = [{ id: 'de', language: 'ger' }, { id: 'nl', language: 'nld' }];
  const preferences = { ...client.defaultPlayerPreferences, audioLanguage: 'fr', secondaryAudioLanguage: 'nl', subtitlesEnabled: true, subtitleLanguage: 'de', secondarySubtitleLanguage: 'nl' };
  assert.equal(client.preferredAudioTrack(tracks, preferences).id, 'nl');
  assert.equal(client.preferredAudioTrack(tracks, { ...preferences, audioLanguage: 'de' }).id, 'de');
  assert.equal(client.preferredSubtitleTrack(tracks, preferences).id, 'de');
  assert.equal(client.preferredSubtitleTrack(tracks, { ...preferences, subtitleLanguage: 'es' }).id, 'nl');
  assert.equal(client.preferredSubtitleTrack(tracks, { ...preferences, subtitleLanguage: 'es', secondarySubtitleLanguage: null }), undefined);
});

test('source autoplay picks the first playable or first matching source, and never an unavailable one', () => {
  const sources = [{ id: 'a', addon: 'One', label: 'Torrent', unavailable: true }, { id: 'b', addon: 'One', label: '720p' }, { id: 'c', addon: 'Two', label: '4K', description: '2160p HDR' }];
  const preferences = client.defaultPlayerPreferences;
  assert.equal(client.autoPlaySource(sources, preferences), undefined);
  assert.equal(client.autoPlaySource(sources, { ...preferences, streamAutoPlay: 'first' }).id, 'b');
  assert.equal(client.autoPlaySource(sources, { ...preferences, streamAutoPlay: 'regex', streamAutoPlayRegex: '2160p|4k' }).id, 'c');
  assert.equal(client.autoPlaySource(sources, { ...preferences, streamAutoPlay: 'regex', streamAutoPlayRegex: 'torrent' }), undefined);
  assert.equal(client.autoPlaySource(sources, { ...preferences, streamAutoPlay: 'regex', streamAutoPlayRegex: '(' }), undefined);
});

test('the next-episode card appears at the chosen percentage or minutes before the end', () => {
  const preferences = client.defaultPlayerPreferences;
  assert.equal(client.nextEpisodeLeadSeconds(2400, { ...preferences, nextEpisodeMode: 'percent', nextEpisodePercent: 95 }), 120);
  assert.equal(client.nextEpisodeLeadSeconds(2400, { ...preferences, nextEpisodeMode: 'minutes', nextEpisodeMinutes: 3 }), 180);
  assert.equal(client.nextEpisodeLeadSeconds(60, { ...preferences, nextEpisodeMode: 'minutes', nextEpisodeMinutes: 3 }), 60);
  assert.equal(client.nextEpisodeLeadSeconds(0, preferences), 0);
});
