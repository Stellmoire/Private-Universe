import test from 'node:test';
import assert from 'node:assert/strict';
import {browserLoginFromEnv} from '../server/browser-login.mjs';
import {newSession,sessionHash} from '../server/auth.mjs';
import {makeFixture,AUTHOR,READER,READER2,OUTSIDER,BOT} from './fixtures.mjs';
import {makeOidcFixture,OIDC_NOW,cookiePair} from './browser-login-fixture.mjs';

const callback='/api/browser-login/callback?';
test('browser flow binds state and cookie, uses PKCE and rotates only its prior session',async()=>{
  const provider=await makeOidcFixture(),previous=newSession();
  const flow=provider.login.start('__Host-pu='+previous,{personal:true});
  assert.match(flow.cookie,/; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=300$/);
  const cookie=cookiePair(flow.cookie),params=provider.register(flow.authorizationUrl,AUTHOR);
  assert.equal(await provider.login.complete('',params),null);
  assert.equal(await provider.login.complete(cookie+'; '+cookie,params),null);
  const wrongState=new URLSearchParams(params);wrongState.set('state',newSession());
  assert.equal(await provider.login.complete(cookie,wrongState),null);
  const duplicates=new URLSearchParams(params);duplicates.append('state',params.get('state'));
  assert.equal(await provider.login.complete(cookie,duplicates),null);
  assert.equal(provider.exchanges(),0);
  const [a,b]=await Promise.all([provider.login.complete(cookie,params),provider.login.complete(cookie,params)]);
  assert.deepEqual(a,{id:String(AUTHOR),previousSessionHash:sessionHash(previous),returnTo:'/?space=personal'});
  assert.equal(b,null);assert.equal(provider.exchanges(),1);
  assert.equal(await provider.login.complete(cookie,params),null);
});

test('wrong signature/issuer/audience/nonce/time/identity or exchange fails closed',async()=>{
  const provider=await makeOidcFixture();
  const cases=[{wrongKey:true},{claims:{iss:'https://fixture.invalid'}},{claims:{aud:'987654321'}},
    {claims:{nonce:newSession()}},{dropNonce:true},{claims:{exp:OIDC_NOW-31}},
    {claims:{iat:OIDC_NOW-331}},{claims:{iat:OIDC_NOW+31}},{dropId:true},
    {claims:{id:0}},{claims:{id:1.5}},{claims:{id:'not-an-id'}},{claims:{sub:''}},
    {failure:true},{oversize:true}];
  for(const options of cases){
    const flow=provider.login.start(),params=provider.register(flow.authorizationUrl,AUTHOR,options);
    assert.equal(await provider.login.complete(cookiePair(flow.cookie),params),null,JSON.stringify(options));
    assert.equal(await provider.login.complete(cookiePair(flow.cookie),params),null);
  }
  const canceled=provider.login.start(),params=provider.register(canceled.authorizationUrl,AUTHOR);
  params.set('error','access_denied');const before=provider.exchanges();
  assert.equal(await provider.login.complete(cookiePair(canceled.cookie),params),null);
  assert.equal(provider.exchanges(),before);
  params.delete('error');
  assert.equal(await provider.login.complete(cookiePair(canceled.cookie),params),null);
});

test('flow storage is bounded, expires, and replacement invalidates only the old flow',async()=>{
  let now=OIDC_NOW;
  const provider=await makeOidcFixture({maxFlows:1,clock:()=>now});
  const first=provider.login.start(),p1=provider.register(first.authorizationUrl,AUTHOR);
  assert.equal(provider.login.start(),null);
  const second=provider.login.start(cookiePair(first.cookie)),p2=provider.register(second.authorizationUrl,AUTHOR);
  assert.ok(second);assert.equal(await provider.login.complete(cookiePair(first.cookie),p1),null);
  now+=300;
  assert.equal(await provider.login.complete(cookiePair(second.cookie),p2),null);
  assert.ok(provider.login.start());
});

test('disabled configuration keeps Mini App login and exposes no browser flow',async t=>{
  assert.equal(browserLoginFromEnv({},{botId:BOT,origin:'https://fixture.invalid'}),null);
  assert.throws(()=>browserLoginFromEnv({VELOUR_BROWSER_LOGIN:'1'},{botId:BOT,origin:'https://fixture.invalid'}));
  assert.throws(()=>browserLoginFromEnv({VELOUR_BROWSER_LOGIN:'yes'},{botId:BOT,origin:'https://fixture.invalid'}));
  const f=await makeFixture();t.after(()=>f.close());
  assert.deepEqual(await (await f.request('/api/browser-login')).json(),{enabled:false});
  assert.equal((await f.request('/api/browser-login/start',{method:'POST',value:{}})).status,404);
  assert.equal((await f.request('/api/browser-login/callback')).status,404);
  assert.equal((await f.login(AUTHOR)).res.status,200);
});

test('browser HTTP routes reuse canonical identity, private workspace, ACL and logout',async t=>{
  const provider=await makeOidcFixture();
  let granted=[];
  const f=await makeFixture({browserLogin:provider.login,editablePhonesFor:id=>id===String(READER)?granted:[]});
  t.after(()=>f.close());
  const first=f.store.createPhone('Fixture A'),second=f.store.createPhone('Fixture B');granted=[first];
  const native=await f.login(AUTHOR);
  assert.equal(native.res.status,200);
  assert.deepEqual(await (await f.request('/api/browser-login')).json(),{enabled:true});
  assert.equal((await f.request('/api/browser-login/start',{method:'POST',value:{},originOverride:'https://wrong.invalid'})).status,403);
  assert.equal((await f.request('/api/browser-login/start',{method:'POST',value:{returnTo:'https://wrong.invalid'}})).status,400);
  const before=await (await f.request('/api/personal/context',{cookie:native.cookie})).json();
  async function begin(id,previous,personal=false){
    const start=await f.request('/api/browser-login/start',{method:'POST',cookie:previous,value:{personal}});
    assert.equal(start.status,200);
    const cookie=cookiePair(start.headers.get('set-cookie')),params=provider.register((await start.json()).authorizationUrl,id);
    return {cookie,params};
  }
  async function finish(flow){
    return f.request(callback+flow.params,{cookie:flow.cookie,redirect:'manual'});
  }
  async function signIn(id,previous,personal=false){
    const flow=await begin(id,previous,personal),res=await finish(flow);
    assert.equal(res.status,303);assert.equal(res.headers.get('location'),personal?'/?space=personal':'/');
    const cookies=res.headers.getSetCookie(),session=cookies.find(v=>v.startsWith('__Host-pu='));
    assert.match(session,/; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200$/);
    assert.ok(cookies.some(v=>v.startsWith('__Host-pu-login=;')&&v.includes('Max-Age=0')));
    return {cookie:cookiePair(session),flow};
  }
  const owner=await signIn(AUTHOR,native.cookie,true);
  assert.deepEqual(await (await f.request('/api/me',{cookie:owner.cookie})).json(),{role:'author'});
  assert.deepEqual(await (await f.request('/api/personal/context',{cookie:owner.cookie})).json(),before);
  assert.equal((await f.request('/api/me',{cookie:native.cookie})).status,401);
  assert.equal((await finish(owner.flow)).headers.get('location'),'/?login=failed');
  const scoped=await signIn(READER);
  assert.deepEqual(await (await f.request('/api/me',{cookie:scoped.cookie})).json(),{role:'reader',editablePhones:[first]});
  const write=(id,cookie)=>f.request('/api/phones/'+id+'/dossier',{method:'POST',cookie,value:{fields:{fullName:'Fixture'},published:true}});
  assert.equal((await write(first,scoped.cookie)).status,200);
  assert.equal((await write(second,scoped.cookie)).status,403);
  const reader=await signIn(READER2);
  assert.deepEqual(await (await f.request('/api/me',{cookie:reader.cookie})).json(),{role:'reader'});
  assert.equal((await write(first,reader.cookie)).status,403);
  const denied=await finish(await begin(OUTSIDER));
  assert.equal(denied.status,303);assert.equal(denied.headers.get('location'),'/?login=failed');
  assert.ok(!denied.headers.getSetCookie().some(v=>v.startsWith('__Host-pu=')));
  f.revokeReader();assert.equal((await f.request('/api/me',{cookie:scoped.cookie})).status,401);
  assert.equal((await f.request('/api/logout',{method:'POST',cookie:owner.cookie,value:{}})).status,200);
  assert.equal((await f.request('/api/me',{cookie:owner.cookie})).status,401);
});

test('public reader policy does not grant author privileges to a browser identity',async t=>{
  const provider=await makeOidcFixture(),f=await makeFixture({browserLogin:provider.login,publicReaders:true});
  t.after(()=>f.close());
  const start=await f.request('/api/browser-login/start',{method:'POST',value:{}});
  const res=await f.request(callback+provider.register((await start.json()).authorizationUrl,OUTSIDER),
    {cookie:cookiePair(start.headers.get('set-cookie')),redirect:'manual'});
  assert.equal(res.status,303);
  const cookie=cookiePair(res.headers.getSetCookie().find(v=>v.startsWith('__Host-pu=')));
  assert.deepEqual(await (await f.request('/api/me',{cookie})).json(),{role:'reader'});
  assert.equal((await f.request('/api/phones',{method:'POST',cookie,value:{name:'Not allowed'}})).status,403);
});
