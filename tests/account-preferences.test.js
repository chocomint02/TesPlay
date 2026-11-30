import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/account-preferences.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const { AccountPreferencesController } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function fixture(request) {
  const snapshots = [], errors = [];
  const controller = new AccountPreferencesController({ request, publish: value => snapshots.push(value), onError: reason => errors.push(reason) });
  return { controller, snapshots, errors, latest: () => snapshots.at(-1) };
}
const settings = autoPlayNext => ({ preferences: { autoPlayNext } });

test('old reads cannot cross an A to B to A account switch even if requests ignore abort', async () => {
  const requests = [];
  const f = fixture((path, body, method, signal) => {
    const result = deferred(); requests.push({ ...result, signal }); return result.promise;
  });
  f.controller.activate('A'); const oldA = f.controller.load();
  f.controller.activate('B'); const oldB = f.controller.load();
  f.controller.activate('A'); const newA = f.controller.load();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests[1].signal.aborted, true);
  requests[2].resolve(settings(false)); await newA;
  requests[0].resolve(settings(true)); requests[1].reject(new Error('old account failed'));
  await Promise.all([oldA, oldB]);
  assert.equal(f.latest().preferences.autoPlayNext, false);
  assert.equal(f.latest().ready, true);
  assert.deepEqual(f.errors, []);
});

test('a pending refresh cannot overwrite a newer save and refresh during a save is skipped', async () => {
  const read = deferred(), write = deferred(); let calls = 0;
  const f = fixture((path, body) => { calls++; return body ? write.promise : read.promise; });
  f.controller.activate('account'); const loading = f.controller.load();
  const saving = f.controller.update({ autoPlayNext: false });
  await f.controller.load(); assert.equal(calls, 2);
  write.resolve(settings(false)); await saving;
  read.resolve(settings(true)); await loading;
  assert.deepEqual(f.latest(), { preferences: { autoPlayNext: false }, ready: true, busy: false });
});

test('failed saves retain the confirmed choice and allow a later retry', async () => {
  let fail = true;
  const f = fixture(async (path, body) => {
    if (!body) return settings(true);
    if (fail) throw new Error('save failed');
    return settings(body.preferences.autoPlayNext);
  });
  f.controller.activate('account'); await f.controller.load();
  await f.controller.update({ autoPlayNext: false });
  assert.equal(f.latest().preferences.autoPlayNext, true);
  assert.equal(f.latest().busy, false); assert.equal(f.errors.length, 1);
  fail = false; await f.controller.update({ autoPlayNext: false });
  assert.equal(f.latest().preferences.autoPlayNext, false);
});

test('a delayed save from a previous account does not publish or toast into the new account', async () => {
  const oldSave = deferred();
  const f = fixture(async (path, body) => body ? oldSave.promise : settings(true));
  f.controller.activate('A'); await f.controller.load();
  const saving = f.controller.update({ autoPlayNext: false });
  f.controller.activate('B'); await f.controller.load();
  oldSave.reject(new Error('A failed')); await saving;
  assert.equal(f.latest().preferences.autoPlayNext, true);
  assert.deepEqual(f.errors, []);
});

test('remote sessions read account choices but do not write', async () => {
  const calls = [];
  const f = fixture(async (path, body) => { calls.push(body); return settings(false); });
  f.controller.activate('account', false); await f.controller.load();
  await f.controller.update({ autoPlayNext: true });
  assert.deepEqual(calls, [undefined]);
  assert.equal(f.latest().preferences.autoPlayNext, false);
});
