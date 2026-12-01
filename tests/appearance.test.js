import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';
import { defaultAppearance, readAppearance, validateAppearance } from '../server/appearance.js';

test('appearance belongs to the profile, validates every option and survives a restart', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'tesplay-appearance-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let store = createStore({ dataDir });
  const user = store.createOwner({ name: 'Viewer', username: 'viewer', passwordHash: 'fixture' }), profile = store.profiles(user.id)[0];
  assert.deepEqual(store.appearance(user.id, profile.id), defaultAppearance);
  const rows = [{ key: 'c1:movie:top', title: '  Popular films ' }, { key: 'c1:series:top', hidden: true }, { key: 'c1:movie:new', hidden: false }];
  store.saveAppearance(user.id, profile.id, { theme: 'ocean', amoled: true, posterWidth: 'large', posterCorners: 'pill', rows, heroSources: ['c1:movie:top'] });
  const expected = { ...defaultAppearance, theme: 'ocean', amoled: true, posterWidth: 'large', posterCorners: 'pill', heroSources: ['c1:movie:top'], rows: [{ key: 'c1:movie:top', title: 'Popular films' }, { key: 'c1:series:top', hidden: true }, { key: 'c1:movie:new' }] };
  assert.deepEqual(store.appearance(user.id, profile.id), expected);
  store.close(); store = createStore({ dataDir });
  try {
    assert.deepEqual(store.appearance(user.id, profile.id), expected);
    assert.throws(() => store.appearance('someone-else', profile.id), { status: 404 });
  } finally { store.close(); }
  for (const invalid of [{}, { unknown: true }, { theme: 'neon' }, { amoled: 'yes' }, { posterWidth: 'huge' }, { posterCorners: 9 },
    { continueWatchingStyle: 'grid' }, { detailsBackground: 'video' }, { heroSources: ['bad key with spaces'] }, { heroSources: ['a', 'a'] },
    { rows: [{ key: 'a' }, { key: 'a' }] }, { rows: [{ key: 'a', extra: 1 }] }, { rows: [{ key: 'a', title: 'x'.repeat(81) }] }, { rows: 'all' }])
    assert.throws(() => validateAppearance(invalid), { status: 400 }, JSON.stringify(invalid));
});

test('saved appearance from another version falls back field by field', () => {
  const value = readAppearance(JSON.stringify({ theme: 'neon', posterWidth: 'large', rows: [{ key: 'ok' }], removed: 1 }));
  assert.equal(value.theme, 'white');
  assert.equal(value.posterWidth, 'large');
  assert.deepEqual(value.rows, [{ key: 'ok' }]);
  assert.equal('removed' in value, false);
  assert.deepEqual(readAppearance('not json'), defaultAppearance);
});
