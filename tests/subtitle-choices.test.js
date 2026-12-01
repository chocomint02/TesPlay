import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

function moduleUrl(path) {
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
}
const { subtitleChoices, languageGroups, automaticSubtitle, languageKey } = await import(moduleUrl('../src/subtitle-choices.ts'));

const engineTracks = [
  { id: 'a', label: 'English 1', language: 'eng', default: false, forced: false, origin: 'external' },
  { id: 'b', label: 'English 2 · Matches this file', language: 'eng', default: false, forced: false, origin: 'external' },
  { id: 'c', label: 'Spanish', language: 'spa', default: false, forced: false, origin: 'external' },
  { id: 'd', label: 'Portuguese', language: 'pob', default: false, forced: false, origin: 'external' },
];
const addonDetails = new Map([['a', { source: 'OpenSubtitles v3' }], ['b', { source: 'OpenSubtitles v3', name: 'Show.S01E01.1080p.WEB-DL-NTb', match: 'file' }]]);
const embedded = [
  { id: 'embedded-3', number: 3, codec: 'srt', language: 'eng', name: null, default: true, forced: false, hearingImpaired: false },
  { id: 'embedded-4', number: 4, codec: 'ass', language: 'eng', name: 'English [CC]', default: false, forced: false, hearingImpaired: true },
  { id: 'embedded-5', number: 5, codec: 'srt', language: 'ger', name: 'Signs', default: false, forced: true, hearingImpaired: false },
];
const on = { subtitlesEnabled: true, subtitleLanguage: 'en', secondarySubtitleLanguage: null };

test('choices carry source badges, detailed names and match notes', () => {
  const choices = subtitleChoices({ engineTracks, addonDetails, embedded, pasted: true });
  assert.deepEqual(choices.map(c => [c.key, c.badge, c.title, c.notes.join('|')]), [
    ['embedded-3', 'Built-in', 'English', ''], ['embedded-4', 'Built-in', 'English · English [CC]', 'SDH|Styled (ASS)'], ['embedded-5', 'Built-in', 'German · Signs', 'Forced'],
    ['engine:a', 'OpenSubtitles v3', 'English 1', ''], ['engine:b', 'OpenSubtitles v3', 'Show.S01E01.1080p.WEB-DL-NTb', 'Matches this file'],
    ['engine:c', 'Addon', 'Spanish', ''], ['engine:d', 'Addon', 'Portuguese', ''], ['pasted', 'Pasted', 'Your subtitles', '']]);
  const groups = languageGroups(choices, { subtitleLanguage: 'es', secondarySubtitleLanguage: null });
  assert.deepEqual(groups.map(g => [g.name, g.choices.length]), [['Spanish', 1], ['English', 4], ['German', 1], ['Portuguese', 1], ['Other', 1]]);
  assert.equal(languageKey('pob'), 'pt'); assert.equal(languageKey('und'), ''); assert.equal(languageKey('ger'), 'de');
});

test('built-in tracks win, then files matched to this release, never forced tracks', () => {
  const all = subtitleChoices({ engineTracks, addonDetails, embedded, pasted: false });
  assert.equal(automaticSubtitle(all, on).key, 'embedded-3');
  assert.equal(automaticSubtitle(all.filter(c => c.key !== 'embedded-3'), on).key, 'embedded-4');
  const addonsOnly = subtitleChoices({ engineTracks, addonDetails, embedded: [], pasted: false });
  assert.equal(automaticSubtitle(addonsOnly, on).key, 'engine:b');
  assert.equal(automaticSubtitle(all, { ...on, subtitleLanguage: 'de' }), undefined);
  assert.equal(automaticSubtitle(all, { ...on, subtitleLanguage: 'fr', secondarySubtitleLanguage: 'es' }).key, 'engine:c');
  assert.equal(automaticSubtitle(all, { ...on, subtitleLanguage: null }).key, 'embedded-3');
  assert.equal(automaticSubtitle(addonsOnly, { ...on, subtitleLanguage: null }).key, 'engine:a');
  assert.equal(automaticSubtitle(all, { ...on, subtitlesEnabled: false }), undefined);
});
