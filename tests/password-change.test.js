import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ts from 'typescript';
import {createApp} from '../server/index.js';

const password='original owner password';
const newPassword='a brand new owner password';

async function fixture(t) {
  const dataDir=await mkdtemp(join(tmpdir(),'tesplay-password-'));
  const instance=await createApp({dataDir,setupToken:'password-test-setup',registerProviders:false,quiet:true});
  const server=instance.app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(async()=>{instance.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(dataDir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`;
  const client=(userAgent='Chrome/130 Tesla')=>{
    let cookie='';
    const request=async(path,body,method=body===undefined?'GET':'POST')=>{
      const response=await fetch(base+path,{method,headers:{cookie,'User-Agent':userAgent,...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
      if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
      return{status:response.status,data:await response.json()};
    };
    return request;
  };
  const owner=client();
  await owner('/api/auth/setup',{name:'Owner',username:'owner_user',password,setupToken:'password-test-setup'});
  return{owner,client,store:instance.store};
}
const login=(c,user='owner_user',pass=password)=>c('/api/auth/login',{username:user,password:pass});
const change=(c,currentPassword,next)=>c('/api/account/password',{currentPassword,newPassword:next});

test('the owner changes their password with the current one; other sign-ins end and this one stays',async t=>{
  const f=await fixture(t),other=f.client('Safari/605 iPhone'),guest=f.client('Safari/605 iPhone');
  assert.equal((await login(other)).status,200);
  const qr=(await f.owner('/api/remote/pair',{})).data;
  assert.equal((await guest('/api/auth/remote/redeem',{code:qr.code,token:qr.token})).status,200);

  const result=await change(f.owner,password,newPassword);
  assert.equal(result.status,200);
  assert.equal(result.data.endedSessions,2);

  assert.equal((await f.owner('/api/auth/status')).data.user.username,'owner_user');
  assert.equal((await other('/api/auth/status')).data.user,null);
  assert.equal((await guest('/api/auth/status')).data.user,null);
  assert.equal((await login(f.client())).status,401);
  assert.equal((await login(f.client(),'owner_user',newPassword)).status,200);
});

test('a wrong or missing current password changes nothing',async t=>{
  const f=await fixture(t),other=f.client();
  await login(other);
  const wrong=await change(f.owner,'not the right password',newPassword);
  assert.equal(wrong.status,403);
  assert.match(wrong.data.error,/current password is incorrect/);
  assert.equal((await change(f.owner,'',newPassword)).status,400);
  assert.equal((await change(f.owner,undefined,newPassword)).status,400);
  assert.equal((await other('/api/auth/status')).data.user.username,'owner_user');
  assert.equal((await login(f.client())).status,200);
});

test('the new password follows the sign-up rules and must differ from the current one',async t=>{
  const f=await fixture(t);
  assert.match((await change(f.owner,password,'too short')).data.error,/between 12 and 256/);
  assert.equal((await change(f.owner,password,'x'.repeat(257))).status,400);
  assert.equal((await change(f.owner,password,42)).status,400);
  assert.match((await change(f.owner,password,password)).data.error,/not using now/);
  assert.equal((await login(f.client())).status,200);
});

test('members, signed-out browsers and phone remotes cannot use the owner password change',async t=>{
  const f=await fixture(t);
  await f.owner('/api/accounts',{name:'Member',username:'member_user',password:'member account password'});
  const member=f.client();await login(member,'member_user','member account password');
  assert.equal((await change(member,'member account password',newPassword)).status,403);
  assert.equal((await login(f.client(),'member_user','member account password')).status,200);

  assert.equal((await change(f.client(),password,newPassword)).status,401);

  const qr=(await f.owner('/api/remote/pair',{})).data,phone=f.client('Safari/605 iPhone');
  await phone('/api/auth/remote/redeem',{code:qr.code,token:qr.token});
  assert.equal((await change(phone,password,newPassword)).status,403);
  assert.equal((await login(f.client())).status,200);
});

test('repeated wrong current passwords are rate limited',async t=>{
  const f=await fixture(t);
  let last;
  for(let i=0;i<11;i++)last=await change(f.owner,'still the wrong password',newPassword);
  assert.equal(last.status,429);
  assert.match(last.data.error,/Too many password attempts/);
});

test('the Settings form explains password problems before sending',async()=>{
  const source=ts.transpileModule(await readFile(new URL('../src/password-change.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
  const {passwordChangeProblem}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  assert.equal(passwordChangeProblem('',newPassword,newPassword),'Enter your current password.');
  assert.match(passwordChangeProblem(password,'short','short'),/between 12 and 256/);
  assert.match(passwordChangeProblem(password,newPassword,newPassword+'!'),/do not match/);
  assert.match(passwordChangeProblem(password,password,password),/not using now/);
  assert.equal(passwordChangeProblem(password,newPassword,newPassword),'');
});
