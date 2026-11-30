import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir,networkInterfaces} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import http from 'node:http';
import {createApp} from '../server/index.js';
import {createStore} from '../server/store.js';
import {defaultPlayerPreferences as P} from '../server/player-preferences.js';
import {hashPassword} from '../server/security.js';
const password='test password for libraries';
async function fixture(t,dependencies={}) {
  const dataDir=await mkdtemp(join(tmpdir(),'tesplay-accounts-'));
  const instance=await createApp({dataDir,setupToken:'fixture-owner-setup',quiet:true,providerDependencies:dependencies});
  const server=instance.app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port;
  const client=()=>{let cookie='';const request=async(path,body,method=body?'POST':'GET')=>{const response=await fetch(base+path,{method,headers:{cookie,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual'});if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];const text=await response.text();return{status:response.status,data:response.headers.get('content-type')?.includes('json')?JSON.parse(text):text};};request.cookie=()=>cookie;return request;};
  const owner=client();await owner('/api/auth/setup',{name:'Owner',email:'owner@tesplay.test',password,setupToken:'fixture-owner-setup'});
  const connection=(type,config,name=type)=>instance.store.saveConnection(instance.store.findUser('owner@tesplay.test').id,{type,name,config});
  const member=async(grants=[])=>{const created=await owner('/api/accounts',{name:'Passenger',email:'passenger@tesplay.test',password,grants});assert.equal(created.status,201);const request=client();const login=await request('/api/auth/login',{email:'passenger@tesplay.test',password});assert.equal(login.status,200);return{request,id:created.data.account.id,profileId:login.data.activeProfileId};};
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));instance.close();await rm(dataDir,{recursive:true,force:true});});
  return {...instance,dataDir,base,owner,client,connection,member};
}
const grant=(id,kinds,extra={})=>({connectionId:id,kinds,sections:null,categories:null,...extra});

test('autoplay preferences belong to each account across profiles and remote sessions cannot change them', async t => {
  const f = await fixture(t), member = await f.member(), anonymous = f.client();
  assert.deepEqual((await f.owner('/api/settings')).data.preferences, {autoPlayNext: true});
  assert.deepEqual((await member.request('/api/settings')).data.preferences, {autoPlayNext: true});
  assert.deepEqual((await member.request('/api/settings', {preferences: {autoPlayNext: false}}, 'PATCH')).data.preferences, {autoPlayNext: false});
  const profiles = (await member.request('/api/profiles', {name: 'Another profile', color: '#658a73'})).data.profiles;
  const second = profiles.find(profile => profile.id !== member.profileId);
  assert.equal((await member.request(`/api/profiles/${second.id}/select`, {})).status, 200);
  assert.deepEqual((await member.request('/api/settings')).data.preferences, {autoPlayNext: false});
  assert.deepEqual((await f.owner('/api/settings')).data.preferences, {autoPlayNext: true});
  const remote = f.client(), pairing = (await member.request('/api/remote/pair', {})).data;
  assert.equal((await remote('/api/auth/remote/redeem', {code: pairing.code, token: pairing.token})).status, 200);
  assert.deepEqual((await remote('/api/settings')).data.preferences, {autoPlayNext: false});
  const body = {preferences: {autoPlayNext: true}};
  assert.equal((await remote('/api/settings', body, 'PATCH')).status, 403);
  assert.equal((await anonymous('/api/settings', body, 'PATCH')).status, 401);
  assert.equal((await anonymous('/api/settings')).status, 401);
  assert.deepEqual((await member.request('/api/settings')).data.preferences, {autoPlayNext: false});
});

test('owner creates members, shares encrypted connectors, resets passwords and disables accounts',async t=>{
  const f=await fixture(t),c=f.connection('stremio',{authKey:'private-fixture-key',addons:[]});
  const m=await f.member([grant(c.id,['movie'])]);
  const visible=await m.request('/api/connections');assert.equal(visible.data.connections.length,1);assert.equal(visible.data.connections[0].shared,true);assert.ok(!JSON.stringify(visible.data).includes('private-fixture-key'));
  assert.equal((await m.request('/api/accounts')).status,403);
  assert.equal((await m.request('/api/accounts',{name:'Intruder',email:'another@tesplay.test',password})).status,403);
  assert.equal((await m.request(`/api/connections/${c.id}/config`)).status,403);
  const reset=await f.owner(`/api/accounts/${m.id}`,{password:'replacement member password'},'PATCH');assert.equal(reset.status,200);
  assert.equal((await m.request('/api/connections')).status,401);
  assert.equal((await m.request('/api/auth/login',{email:'passenger@tesplay.test',password})).status,401);
  assert.equal((await m.request('/api/auth/login',{email:'passenger@tesplay.test',password:'replacement member password'})).status,200);
  await f.owner(`/api/accounts/${m.id}`,{disabled:true},'PATCH');
  assert.equal((await m.request('/api/auth/status')).data.user,null);
  assert.equal((await m.request('/api/auth/login',{email:'passenger@tesplay.test',password:'replacement member password'})).status,401);
  assert.equal((await f.owner(`/api/accounts/${m.id}`,{disabled:false},'PATCH')).status,200);
  assert.equal((await m.request('/api/auth/login',{email:'passenger@tesplay.test',password:'replacement member password'})).status,200);
  assert.equal((await m.request('/api/connections')).data.connections.length,1);
  const ownerId=f.store.findUser('owner@tesplay.test').id;
  assert.equal((await f.owner(`/api/accounts/${ownerId}`,{disabled:true},'PATCH')).status,404);
  assert.equal((await f.owner('/api/accounts')).data.accounts.find(a=>a.id===ownerId).role,'owner');
});

test('owner deletes a member and their private state while keeping the owner, other members and shared connections',async t=>{
  const f=await fixture(t),c=f.connection('stremio',{authKey:'private-fixture-key',addons:[]});
  const member=await f.member([grant(c.id,['movie'])]);
  const ownerId=f.store.findUser('owner@tesplay.test').id;
  const other=await f.owner('/api/accounts',{name:'Other member',username:'other_member',password,grants:[grant(c.id,['movie'])]});
  assert.equal(other.status,201);
  const item={id:'saved-film',title:'Saved film',type:'movie',source:'Stremio',connectionId:c.id};
  f.store.toggleFavorite(member.profileId,item);
  f.store.saveProgress(member.profileId,item,45,120);
  f.store.updateQueue(member.profileId,'add',item);
  f.store.toggleStar(member.profileId,{connectionId:c.id,kind:'category',id:'movie:top',title:'Saved catalog'});
  f.store.savePreferences(member.id,{autoPlayNext:false});
  f.store.savePlayerPreferences(member.id,member.profileId,{subtitleLanguage:'en',subtitlesEnabled:true});
  f.store.createProfile(member.id,'Second profile','#658a73');
  const secondSession=f.store.createSession(member.id,'member-second-session-of-sufficient-length');
  assert.equal((await member.request(`/api/accounts/${other.data.account.id}`,{},'DELETE')).status,403);
  assert.equal((await f.client()(`/api/accounts/${member.id}`,{},'DELETE')).status,401);
  assert.equal((await f.owner(`/api/accounts/${ownerId}`,{},'DELETE')).status,404);
  assert.equal((await f.owner(`/api/accounts/${member.id}`,{},'DELETE')).status,200);
  assert.equal((await member.request('/api/connections')).status,401);
  assert.equal((await member.request('/api/auth/login',{username:'passenger',password})).status,401);
  assert.equal(f.store.getSession('member-second-session-of-sufficient-length'),null);
  assert.equal(f.store.db.prepare('SELECT id FROM sessions WHERE id=?').get(secondSession.id),undefined);
  assert.equal(f.store.findUserById(member.id),null);
  assert.deepEqual(f.store.profiles(member.id),[]);
  for(const table of ['favorites','progress','watch_queue','profile_stars','profile_player_preferences'])assert.equal(f.store.db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE profile_id=?`).get(member.profileId).count,0);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS count FROM connection_grants WHERE user_id=?').get(member.id).count,0);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS count FROM user_preferences WHERE user_id=?').get(member.id).count,0);
  assert.ok(f.store.findUserById(ownerId));assert.ok(f.store.findUserById(other.data.account.id));
  assert.equal(f.store.getConnection(ownerId,c.id).config.authKey,'private-fixture-key');
  assert.equal((await f.owner('/api/accounts')).data.accounts.length,2);
  assert.deepEqual(f.store.db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal((await f.owner(`/api/accounts/${member.id}`,{},'DELETE')).status,404);
});

test('legacy demo saves no longer appear while connected titles remain visible',async t=>{
  const f=await fixture(t),owner=f.store.findUser('owner@tesplay.test'),profile=f.store.profiles(owner.id)[0];
  const c=f.connection('stremio',{authKey:'private-fixture-token',addons:[]});
  const demo={id:'sintel',title:'Sintel',type:'movie',source:'Open cinema'};
  const connected={...demo,connectionId:c.id};
  for(const item of [demo,connected]){f.store.toggleFavorite(profile.id,item);f.store.saveProgress(profile.id,item,45,120);}
  const state=await f.owner('/api/library/state');assert.equal(state.status,200);
  assert.equal(state.data.favorites.length,1);assert.equal(state.data.progress.length,1);
  assert.ok(state.data.favorites.some(item=>item.connectionId===c.id));
  assert.ok(!state.data.favorites.some(item=>item.id==='sintel'&&!item.connectionId));
});

test('legacy singleton migration preserves the owner, credentials, profiles, sessions and foreign keys',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tesplay-legacy-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let store=createStore({dataDir:dir});const owner=store.createOwner({name:'Existing',email:'existing@tesplay.test',passwordHash:await hashPassword(password)});
  const c=store.saveConnection(owner.id,{type:'stremio',name:'Existing library',config:{authKey:'existing-fixture-secret',addons:[]}});
  const token='legacy-test-session-token-of-sufficient-length',session=store.createSession(owner.id,token),profile=store.profiles(owner.id)[0];
  store.saveProgress(profile.id,{id:'saved-film',title:'Saved film',type:'movie',source:'Stremio',connectionId:c.id},45,120);store.close();
  const legacy=new DatabaseSync(join(dir,'aperture.sqlite'));
  legacy.exec(`PRAGMA foreign_keys=OFF;BEGIN;
    CREATE TABLE users_old (id TEXT PRIMARY KEY,singleton INTEGER NOT NULL UNIQUE DEFAULT 1 CHECK(singleton=1),name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,created_at TEXT NOT NULL);
    INSERT INTO users_old (id,name,email,password_hash,created_at) SELECT id,name,email,password_hash,created_at FROM users;
    DROP TABLE users; ALTER TABLE users_old RENAME TO users;COMMIT;`);legacy.close();
  store=createStore({dataDir:dir});
  assert.equal(store.findUser(owner.email).role,'owner');assert.equal(store.getSession(token).session.id,session.id);
  assert.equal(store.profiles(owner.id)[0].id,profile.id);assert.equal(store.getConnection(owner.id,c.id).config.authKey,'existing-fixture-secret');
  assert.equal(store.libraryState(profile.id).progress[0].seconds,45);assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);
  store.createMember({name:'New member',email:'new@tesplay.test',passwordHash:await hashPassword(password),grants:[]});assert.equal(store.listAccounts().length,2);store.close();
});

test('anonymous visitors cannot read libraries, playback, sharing or saved queues',async t=>{
  const f=await fixture(t),anonymous=f.client();
  for(const path of ['/api/connections','/api/catalog','/api/playback','/api/library/state','/api/accounts','/api/media/unknown'])assert.equal((await anonymous(path)).status,401,path);
  assert.equal((await anonymous('/api/library/queue',{action:'clear'})).status,401);
  assert.equal((await anonymous('/api/library/stars',{connectionId:'unknown',kind:'category',id:'movie:top',title:'A'})).status,401);
});

test('resetting a member password also revokes a previously approved sign-in QR',async t=>{
  const f=await fixture(t),m=await f.member(),screen=f.client();
  const init=await screen('/api/auth/qr/init',{});const token=new URLSearchParams(new URL(init.data.verificationUrl).hash.slice(1)).get('token');
  assert.equal((await m.request('/api/auth/qr/approve',{id:init.data.id,token})).status,200);
  await f.owner(`/api/accounts/${m.id}`,{password:'another replacement password'},'PATCH');
  assert.equal((await screen('/api/auth/qr/poll',{id:init.data.id})).status,410);
});

test('existing YouTube favorites migrate once into the ordered watch playlist',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tesplay-queue-migration-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let store=createStore({dataDir:dir});const owner=store.createOwner({name:'Owner',email:'queue@tesplay.test',passwordHash:await hashPassword(password)});
  const c=store.saveConnection(owner.id,{type:'youtube',name:'API',config:{authMode:'apiKey',apiKey:'fixture'}}),p=store.profiles(owner.id)[0];
  for(const id of ['abcdefghijk','lmnopqrstuv'])store.toggleFavorite(p.id,{id,type:'video',title:id,source:'API',connectionId:c.id});
  store.toggleFavorite(p.id,{id:'movie',type:'movie',title:'Retained movie',source:'Plex'});
  store.db.prepare("DELETE FROM schema_migrations WHERE name='youtube-watch-playlist'").run();store.close();
  store=createStore({dataDir:dir});assert.deepEqual(store.queue(p.id).map(i=>i.id),['abcdefghijk','lmnopqrstuv']);assert.deepEqual(store.libraryState(p.id).favorites.map(i=>i.id),['movie']);store.close();
  store=createStore({dataDir:dir});assert.equal(store.queue(p.id).length,2);assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);store.close();
});

test('username accounts need no email, log in case-insensitively, and keep legacy owner email login working',async t=>{
 const f=await fixture(t);
 const created=await f.owner('/api/accounts',{name:'Passenger',username:'movie_fan',password,grants:[]});assert.equal(created.status,201);assert.equal(created.data.account.username,'movie_fan');assert.equal(created.data.account.email,null);
 const member=f.client();assert.equal((await member('/api/auth/login',{username:'MOVIE_FAN',password})).status,200);
 assert.equal((await f.owner('/api/accounts',{name:'Duplicate',username:'Movie_Fan',password,grants:[]})).status,409);
 assert.equal((await f.client()('/api/auth/login',{email:'owner@tesplay.test',password})).status,200);
 assert.equal((await f.owner('/api/accounts',{name:'Invalid',username:'bad name',password,grants:[]})).status,400);
 assert.equal(f.store.db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('phone selection sends a playable title only to its paired screen and preserves account and profile boundaries',async t=>{
 const f=await fixture(t),c=f.connection('stremio',{authKey:'fixture',addons:[]});
 const phone=f.client();await phone('/api/auth/login',{email:'owner@tesplay.test',password});
 const pair=(await f.owner('/api/remote/pair',{})).data;assert.equal((await phone('/api/remote/join',{code:pair.code})).status,200);
 // A phone cannot become a second command listener that plays its own cast.
 assert.equal((await phone(`/api/remote/events?roomId=${pair.roomId}`)).status,403);
 const abort=new AbortController();
 const response=await fetch(`${f.base}/api/remote/events?roomId=${pair.roomId}`,{headers:{cookie:f.owner.cookie()},signal:abort.signal});
 const reader=response.body.getReader();await reader.read();t.after(()=>{abort.abort();void reader.cancel().catch(()=>{});});
 const item={id:'selected-film',connectionId:c.id,type:'movie',title:'Selected on phone',source:'Stremio'};
 assert.equal((await phone('/api/remote/command',{roomId:pair.roomId,command:'load',item})).status,200);
 assert.equal((await phone('/api/remote/command',{roomId:pair.roomId,command:'load',item:{...item,type:'folder'}})).status,400);
 assert.equal((await phone('/api/remote/command',{roomId:pair.roomId,command:'load',item:{...item,connectionId:'not-shared'}})).status,404);
 const m=await f.member([grant(c.id,['movie'])]);assert.equal((await m.request('/api/remote/command',{roomId:pair.roomId,command:'load',item})).status,404);
 assert.equal((await m.request(`/api/remote/state?roomId=${pair.roomId}`)).status,404);
 const profile=(await f.owner('/api/profiles',{name:'Other',color:'#658a73'})).data.profiles.find(p=>p.name==='Other');
 await phone(`/api/profiles/${profile.id}/select`,{});assert.equal((await phone(`/api/remote/state?roomId=${pair.roomId}`)).status,404);assert.equal((await phone('/api/remote/command',{roomId:pair.roomId,command:'load',item})).status,404);
});

test('subtitle preference belongs to the selected profile, survives selection, and is deleted with the profile',async t=>{
 const f=await fixture(t);const original=(await f.owner('/api/auth/status')).data.activeProfileId;
 assert.deepEqual((await f.owner('/api/player/preferences')).data,{...P,subtitleLanguage:null,subtitlesEnabled:false,audioLanguage:null,qualityId:'auto'});
 assert.equal((await f.owner('/api/player/preferences',{subtitleLanguage:'eng',subtitlesEnabled:true},'PATCH')).status,200);
 const second=(await f.owner('/api/profiles',{name:'Second',color:'#658a73'})).data.profiles.find(p=>p.id!==original);
 await f.owner(`/api/profiles/${second.id}/select`,{});
 assert.deepEqual((await f.owner('/api/player/preferences')).data,{...P,subtitleLanguage:null,subtitlesEnabled:false,audioLanguage:null,qualityId:'auto'});
 assert.equal((await f.owner('/api/player/preferences',{subtitleLanguage:'en',subtitlesEnabled:'yes'},'PATCH')).status,400);
 await f.owner(`/api/profiles/${original}/select`,{});
 assert.deepEqual((await f.owner('/api/player/preferences')).data,{...P,subtitleLanguage:'eng',subtitlesEnabled:true,audioLanguage:null,qualityId:'auto'});
 assert.equal((await f.owner(`/api/profiles/${original}`,{},'DELETE')).status,200);
 assert.deepEqual((await f.owner('/api/player/preferences')).data,{...P,subtitleLanguage:null,subtitlesEnabled:false,audioLanguage:null,qualityId:'auto'});
 assert.equal((await f.owner(`/api/profiles/${second.id}`,{},'DELETE')).status,400);
 assert.deepEqual(f.store.db.prepare('PRAGMA foreign_key_check').all(),[]);
 const member=await f.member();assert.equal((await member.request(`/api/profiles/${second.id}`,{},'DELETE')).status,404);
});

test('household creation saves independent playback defaults and profile writes cannot cross accounts',async t=>{
  const f=await fixture(t),defaults={audioLanguage:'de',subtitleLanguage:'nl',subtitlesEnabled:true,qualityId:'480p'};
  const created=await f.owner('/api/accounts',{name:'New viewer',username:'new-viewer',password,playbackDefaults:defaults});
  assert.equal(created.status,201);
  const viewer=f.client(),login=await viewer('/api/auth/login',{username:'new-viewer',password});
  assert.equal(login.status,200);assert.deepEqual((await viewer('/api/player/preferences')).data,{...P,...defaults});
  assert.deepEqual((await f.owner('/api/player/preferences')).data,{...P,audioLanguage:null,subtitleLanguage:null,subtitlesEnabled:false,qualityId:'auto'});
  assert.throws(()=>f.store.savePlayerPreferences(f.store.findUser('owner@tesplay.test').id,login.data.activeProfileId,{qualityId:'720p'}),/profile was not found/);
  await viewer('/api/player/preferences',{audioLanguage:'en'},'PATCH');
  assert.deepEqual((await viewer('/api/player/preferences')).data,{...P,...defaults,audioLanguage:'en'});
});

test('legacy subtitle preferences migrate without losing captions and new defaults remain available after reopening',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'tesplay-defaults-migration-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const original=createStore({dataDir});
  const user=original.createOwner({name:'Existing viewer',username:'existing',passwordHash:'fixture-hash'}),profile=original.profiles(user.id)[0];
  original.savePlayerPreferences(user.id,profile.id,{subtitleLanguage:'eng',subtitlesEnabled:true});original.close();
  const legacy=new DatabaseSync(join(dataDir,'aperture.sqlite'));
  legacy.exec('ALTER TABLE profile_player_preferences RENAME TO old_player_preferences; CREATE TABLE profile_player_preferences (profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,subtitle_language TEXT,subtitles_enabled INTEGER NOT NULL DEFAULT 0); INSERT INTO profile_player_preferences SELECT profile_id,subtitle_language,subtitles_enabled FROM old_player_preferences; DROP TABLE old_player_preferences;');
  legacy.close();
  const migrated=createStore({dataDir});
  assert.deepEqual(migrated.playerPreferences(user.id,profile.id),{...P,subtitleLanguage:'eng',subtitlesEnabled:true,audioLanguage:null,qualityId:'auto'});
  migrated.savePlayerPreferences(user.id,profile.id,{audioLanguage:'nl',qualityId:'720p'});migrated.close();
  const reopened=createStore({dataDir});
  try { assert.deepEqual(reopened.playerPreferences(user.id,profile.id),{...P,subtitleLanguage:'eng',subtitlesEnabled:true,audioLanguage:'nl',qualityId:'720p'}); }
  finally { reopened.close(); }
});

test('modular account and shared connection routes retain anonymous, member and remote authorization gates', async t => {
  const f = await fixture(t);
  const c = f.connection('stremio', {authKey: 'modular-route-secret', addons: []});
  const member = await f.member([grant(c.id, ['movie'])]);
  const remote = f.client();
  const pairing = (await f.owner('/api/remote/pair', {})).data;
  assert.equal((await remote('/api/auth/remote/redeem', {code: pairing.code, token: pairing.token})).status, 200);
  assert.equal((await remote('/api/auth/status')).data.scope, 'remote');

  const ownerRoutes = [
    ['/api/accounts'],
    ['/api/accounts', {name: 'Forbidden', username: 'forbidden_user', password}],
    [`/api/accounts/${member.id}`, {name: 'Forbidden'}, 'PATCH'],
    [`/api/accounts/${member.id}`, {}, 'DELETE'],
    [`/api/connections/${c.id}/config`],
    [`/api/connections/${c.id}`, {name: 'Replacement'}, 'PUT'],
    [`/api/connections/${c.id}`, {}, 'DELETE'],
  ];
  for (const [request, status] of [[f.client(), 401], [member.request, 403], [remote, 403]]) {
    for (const args of ownerRoutes) {
      assert.equal((await request(...args)).status, status, `${args[2] || (args[1] ? 'POST' : 'GET')} ${args[0]}`);
    }
  }
  for (const [request, status] of [[f.client(), 401], [remote, 403]]) {
    assert.equal((await request('/api/connections', {type: 'stremio', name: 'Replacement'})).status, status);
  }
  const owner = f.store.findUser('owner@tesplay.test');
  assert.equal(f.store.getConnection(owner.id, c.id).config.authKey, 'modular-route-secret');
  assert.equal(f.store.findUserById(member.id).name, 'Passenger');
  assert.equal((await f.owner('/api/accounts')).data.accounts.length, 2);
  assert.equal((await member.request('/api/connections')).status, 200);
  assert.equal((await remote('/api/connections')).status, 200);
});

