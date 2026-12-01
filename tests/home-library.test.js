import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source = ts.transpileModule(fs.readFileSync(new URL('../src/home-library.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { loadHomeConnection, homeFeatures, mergeHomeResult, readHomePreview, writeHomePreview } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const connection = (type, id = type) => ({ id, name: type, type, configured: true });
const item = (id, type = 'movie', c = 'stremio') => ({ id, title: id, type, connectionId: c, source: c });

test('Stremio Home loads one shelf per allowed addon catalog and reports failed catalogs', async () => {
  const c = { ...connection('stremio', 'addons'), access: { kinds: ['movie'] } };
  const requests = [];
  const result = await loadHomeConnection(c, async path => {
    requests.push(path);
    if (path === '/stremio/addons/catalogs') return { items: [], catalogs: [{ id: 'top', name: 'Popular', type: 'movie' }, { id: 'shows', name: 'Shows', type: 'series' }, { id: 'broken', name: 'Broken', type: 'movie' }] };
    const p = new URL(path, 'https://tesplay.test').searchParams;
    if (p.get('category') === 'broken') throw Error('Addon offline');
    return { items: [item('film', 'movie', c.id)] };
  }, new AbortController().signal);
  assert.deepEqual(result.shelves.map(s => [s.id, s.title, s.kind, s.category]), [['addons:movie:top', 'Popular', 'movie', 'top']]);
  assert.deepEqual(result.issues, ['Broken: Addon offline']);
  assert.equal(requests.some(path => path.includes('category=shows')), false);
});
test('featured titles alternate connections and cannot become folder demos on an empty or failed library', async () => {
  const shelves = [{ connectionId: 'a', items: [item('folder', 'folder', 'a'), item('one', 'movie', 'a'), item('two', 'movie', 'a')] }, { connectionId: 'b', items: [item('other', 'movie', 'b')] }];
  assert.deepEqual(homeFeatures(shelves).map(i => i.id), ['one', 'other', 'two']);
  assert.deepEqual(homeFeatures([]), []);
  const failed = await loadHomeConnection(connection('stremio'), async () => { throw Error('Connection failed'); }, new AbortController().signal);
  assert.deepEqual(failed.shelves, []);
  assert.equal(failed.issues[0], 'Connection failed');
});
test('aborted home requests reject instead of publishing rows for the previous profile', async () => {
  const controller = new AbortController();
  await assert.rejects(loadHomeConnection(connection('stremio'), async () => { controller.abort(); return { items: [item('old-profile')], catalogs: [] }; }, controller.signal), { name: 'AbortError' });
});
test('six highlights balance three connections and select their newest titles before older or series content', () => {
  const shelves = ['a', 'b', 'c'].map(connectionId => ({ connectionId, items: [{ ...item('series container', 'series', connectionId), addedAt: '2026-10-01T00:00:00Z' }, ...Array.from({ length: 5 }, (_, i) => ({ ...item(`${connectionId}-${i}`, 'movie', connectionId), addedAt: new Date(2026, 0, i + 1).toISOString() }))] }));
  const featured = homeFeatures(shelves); assert.equal(featured.length, 6);
  for (const c of ['a', 'b', 'c']) assert.deepEqual(featured.filter(i => i.connectionId === c).map(i => i.id), [`${c}-4`, `${c}-3`]);
  assert.ok(featured.every(i => i.type !== 'series'));
});
test('a failed or partial background refresh keeps healthy shelves until replacement data arrives', () => {
  const old = { shelves: [{ id: 'movies', items: [item('old movie')] }, { id: 'shows', items: [item('old show')] }], issues: [] };
  assert.deepEqual(mergeHomeResult(old, { shelves: [], issues: ['Provider unreachable'] }).shelves, old.shelves);
  const updated = { id: 'movies', items: [item('new movie')] };
  const partial = mergeHomeResult(old, { shelves: [updated], issues: ['Shows unavailable'] });
  assert.deepEqual(partial.shelves, [updated, old.shelves[1]]);
  assert.deepEqual(mergeHomeResult(old, { shelves: [], issues: [] }).shelves, []);
});
test('Home requests an explicit refresh only when instructed', async () => {
  for (const force of [false, true]) {
    await loadHomeConnection(connection('stremio'), async path => {
      if (path.startsWith('/stremio/')) return { items: [], catalogs: [{ id: 'top', name: 'Top', type: 'movie' }] };
      assert.equal(new URL(path, 'https://tesplay.test').searchParams.get('refresh'), force ? '1' : null);
      return { items: [] };
    }, new AbortController().signal, force);
  }
});
test('Home preview survives a reload, isolates identities and invalidates changed grants', () => {
  const values = new Map(), storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const c = connection('stremio'), result = { shelves: [{ id: 'stremio:top', title: 'Films', connectionId: c.id, items: [item('Saved film', 'movie', c.id)] }], issues: [] };
  writeHomePreview('owner:profile', c, result, storage);
  assert.deepEqual(readHomePreview('owner:profile', c, storage), result);
  assert.equal(readHomePreview('other:profile', c, storage), undefined);
  assert.equal(readHomePreview('owner:profile', { ...c, access: { kinds: ['series'] } }, storage), undefined);
  writeHomePreview('owner:profile', c, { shelves: [], issues: ['524'] }, storage);
  assert.deepEqual(readHomePreview('owner:profile', c, storage), result);
  values.set('tesplay:home:v1:owner:profile', 'invalid JSON'); assert.equal(readHomePreview('owner:profile', c, storage), undefined);
});
test('Home loads the catalogs a profile chose, keyed by connection, type and catalog', async () => {
  const c = connection('stremio', 'addons'), requested = [];
  const entries = [{ id: 'top', name: 'Popular', type: 'movie' }, { id: 'top', name: 'Popular', type: 'series' }, { id: 'new', name: 'New', type: 'movie' }];
  const result = await loadHomeConnection(c, async path => {
    if (path.endsWith('/catalogs')) return { items: [], catalogs: entries };
    const p = new URL(path, 'https://tesplay.test').searchParams; requested.push(`${p.get('kind')}:${p.get('category')}`);
    return { items: [item(p.get('category'), p.get('kind'), c.id)] };
  }, new AbortController().signal, false, list => [...list].reverse().filter(entry => entry.key !== 'addons:movie:top'));
  assert.deepEqual(result.shelves.map(s => s.id), ['addons:movie:new', 'addons:series:top']);
  assert.deepEqual(requested.sort(), ['movie:new', 'series:top']);
});
test('Home preview is kept separately for each row selection', () => {
  const values = new Map(), storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const c = connection('stremio'), result = { shelves: [{ id: 'stremio:movie:top', title: 'Top', connectionId: 'stremio', items: [item('a')] }], issues: [] };
  writeHomePreview('owner', c, result, storage, 'rows-a');
  assert.equal(readHomePreview('owner', c, storage, 'rows-a').shelves.length, 1);
  assert.equal(readHomePreview('owner', c, storage, 'rows-b'), undefined);
});
test('featured titles can include series when the hero asks for them', () => {
  const shelves = [{ connectionId: 'a', items: [item('show', 'series', 'a'), item('film', 'movie', 'a'), item('folder', 'folder', 'a')] }];
  assert.deepEqual(homeFeatures(shelves).map(i => i.id), ['film']);
  assert.deepEqual(homeFeatures(shelves, { series: true }).map(i => i.id).sort(), ['film', 'show']);
});
test('profile row settings order, hide and rename rows while new rows keep addon order', async () => {
  const { arrangeRows } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const rows = ['a', 'b', 'c', 'd'].map(key => ({ key, title: key.toUpperCase() }));
  assert.deepEqual(arrangeRows(rows, [{ key: 'c' }, { key: 'a', title: 'First' }, { key: 'b', hidden: true }]).map(r => [r.key, r.title]), [['c', 'C'], ['a', 'First'], ['d', 'D']]);
  assert.deepEqual(arrangeRows(rows, []).map(r => r.key), ['a', 'b', 'c', 'd']);
});
