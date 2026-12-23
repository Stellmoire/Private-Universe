import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyInitData,rolePolicy,readSessionCookie,newSession,sessionHash} from '../server/auth.mjs';

const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const BOT='12345678',NOW=1800000000;
function signed({bot=BOT,time=NOW,user=111111,extra={}}={}){
  const data={auth_date:String(time),query_id:'synthetic-query',user:JSON.stringify({id:user,first_name:'Fixture'}),...extra};
  const text=bot+':WebAppData\n'+Object.keys(data).sort().map(k=>k+'='+data[k]).join('\n');
  return new URLSearchParams({...data,signature:sign(null,Buffer.from(text),privateKey).toString('base64url'),hash:'fixture'}).toString();
}
const verify=raw=>verifyInitData(raw,BOT,{key:publicKey,now:NOW});
test('accepts a correctly signed synthetic identity',()=>assert.equal(verify(signed()),'111111'));
test('rejects wrong bot, stale/future payload, tampering and missing signature',()=>{
  for(const raw of [signed({bot:'87654321'}),signed({time:NOW-301}),signed({time:NOW+31}),signed().replace('111111','222222'),signed().replace(/&signature=[^&]+/,'')])assert.equal(verify(raw),null);
});
test('rejects duplicated and ambiguous fields, malformed users and oversize payload',()=>{
  for(const raw of [signed()+'&user=x',signed({extra:{foo:'a\nb'}}),signed({user:'111111'}),signed({user:0}),signed({user:1e20}),'x'.repeat(17000),''])assert.equal(verify(raw),null);
});
test('role policy permits only the explicitly configured author and readers',()=>{
  const role=rolePolicy('111111',['222222']);
  assert.equal(role('111111'),'author');assert.equal(role('222222'),'reader');assert.equal(role('333333'),null);assert.equal(role(undefined),null);assert.throws(()=>rolePolicy('invalid'));
});
test('public reading opt-in preserves author and rejects invalid identities',()=>{
  const role=rolePolicy('111111',['222222'],{publicReaders:true});
  assert.equal(role('111111'),'author');assert.equal(role('222222'),'reader');assert.equal(role('333333'),'reader');
  for(const id of [undefined,null,0,333333,'0','-1','abc','9999999999999999'])assert.equal(role(id),null);
  assert.throws(()=>rolePolicy('111111',[],{publicReaders:'1'}));
  assert.equal(rolePolicy('111111',[])('333333'),null);
});
test('session tokens are opaque, cookie parser rejects duplicates',()=>{
  const token=newSession();assert.equal(token.length,43);assert.equal(readSessionCookie('a=b; __Host-pu='+token),token);
  assert.equal(readSessionCookie('__Host-pu='+token+'; __Host-pu='+token),null);
  assert.equal(readSessionCookie('__Host-pu=broken'),null);assert.equal(sessionHash(token).length,64);assert.notEqual(sessionHash(token),token);
});
