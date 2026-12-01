import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server/index.js';
import {stremioIdentity} from '../server/stremio.js';
import {stremioProviderFixture} from './helpers/stremio-fixture.js';

test('self-hosted playback works across browsers without a plan, lease or public signup', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'tesplay-self-hosting-'));
  // Old deployment flags must never bring back a payment requirement.
  const provider = stremioProviderFixture();
  const instance = await createApp({dataDir, setupToken: 'fixture-setup', quiet: true,
    registrationEnabled: true, billingEnabled: true, streamLimitsEnabled: true,
    providerDependencies: {remoteData: provider.request, requestRemote: async () => ({headers: {'content-type': 'video/mp4'}, resume() {}})}});
  const server = instance.app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    instance.close();
    await rm(dataDir, {recursive: true, force: true});
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const credentials = {username: 'owner', password: 'self hosted fixture password'};
  const setup = await fetch(origin + '/api/auth/setup', {method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({...credentials, name: 'Owner', setupToken: 'fixture-setup'})});
  assert.equal(setup.status, 201);
  const auth = await setup.json();
  assert.equal(Object.hasOwn(auth, 'registrationEnabled'), false);
  const cookies = [setup.headers.get('set-cookie').split(';')[0]];
  const login = await fetch(origin + '/api/auth/login', {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(credentials)});
  assert.equal(login.status, 200);
  cookies.push(login.headers.get('set-cookie').split(';')[0]);
  const json = (cookie, body) => ({method: 'POST', headers: {cookie, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  provider.state.approved = true;
  const link = await (await fetch(origin + '/api/stremio/link', json(cookies[0], {}))).json();
  const linked = await fetch(origin + '/api/stremio/link/check', json(cookies[0], {id: link.id}));
  assert.equal(linked.status, 200);
  const connection = (await linked.json()).connection;
  const query = more => '?' + new URLSearchParams({connectionId: connection.id, itemId: stremioIdentity('movie', 'ttmovie'), ...more});
  const options = await (await fetch(origin + '/api/playback/options' + query({}), {headers: {cookie: cookies[0]}})).json();
  const sourceId = options.sources.find(source => !source.unavailable).id;
  const playback = await Promise.all(cookies.map(cookie => fetch(origin + '/api/playback' + query({sourceId}), {headers: {cookie}})));
  assert.deepEqual(playback.map(response => response.status), [200, 200]);
  for (const response of playback) assert.match((await response.json()).url, /^\/api\/media\/m_/);
  for (const [endpoint, method] of [['/auth/register', 'POST'], ['/billing', 'GET'],
    ['/billing/checkout', 'POST'], ['/billing/cancel', 'POST'], ['/billing/webhook', 'POST'], ['/streams/acquire', 'POST']]) {
    const response = await fetch(origin + '/api' + endpoint, {method, headers: {cookie: cookies[0], ...(method === 'POST' ? {'Content-Type': 'application/json'} : {})}, ...(method === 'POST' ? {body: '{}'} : {})});
    assert.equal(response.status, 404, endpoint);
  }
  const tables = instance.store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
  for (const name of ['subscriptions', 'subscription_payments', 'stream_leases']) assert.ok(!tables.includes(name));
});
