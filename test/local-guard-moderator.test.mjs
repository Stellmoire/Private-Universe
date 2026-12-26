import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createLocalGuardModerator,LOCAL_GUARD_MODEL} from '../server/local-guard-moderator.mjs';
const key='synthetic-local-key-not-real';
const response=(text='Safety: Safe\nCategories: None',overrides={})=>({model:LOCAL_GUARD_MODEL,
  choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:text}}],...overrides});
async function fixture(t,respond,opts={}){
  const calls=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    calls.push({path:req.url,auth:req.headers.authorization,body:JSON.parse(body)});
    respond(req,res);
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const config={port:server.address().port,apiKey:key,artifactSha256:'a'.repeat(64),verifyService:()=>true,timeoutMs:500,...opts};
  return {calls,moderate:createLocalGuardModerator(config)};
}
const json=(res,value)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
test('real loopback HTTP request uses pinned model and sends only stage text',async t=>{
  let binding;
  const {calls,moderate}=await fixture(t,(_,res)=>json(res,response()),{verifyService:b=>{binding=b;return true;}});
  for(const stage of ['input','context','output'])assert.equal(await moderate({stage,text:'Привет, мир 🌙'}),'allow');
  assert.equal(calls.length,3);
  assert.deepEqual(calls[0],{path:'/v1/chat/completions',auth:'Bearer '+key,body:{model:LOCAL_GUARD_MODEL,
    messages:[{role:'user',content:'Привет, мир 🌙'}],temperature:0,max_tokens:64,stream:false}});
  assert.equal(binding.host,'127.0.0.1');
  assert.equal(JSON.stringify(binding).includes('Привет'),false);
  assert.equal(JSON.stringify(binding).includes(key),false);
});
test('unsafe, ambiguous, conflicting and malformed decisions all deny',async t=>{
  const verdicts=[response('Safety: Unsafe\nCategories: Violent'),response('Safety: Controversial\nCategories: None'),
    response('Safety: Safe\nCategories: None\nSafety: Unsafe'),response('Safety: Safe\nCategories: PII'),
    response('Safe'),response(undefined,{model:'wrong'}),response(undefined,{choices:[]}),{error:'synthetic'}];
  let i=0;
  const {moderate}=await fixture(t,(_,res)=>json(res,verdicts[i++]));
  for(const v of verdicts)assert.equal(await moderate({stage:'input',text:'Neutral fixture'}),'deny');
});
test('redirects, bad content type, oversized or non-JSON response fail closed',async t=>{
  const responses=[res=>{res.writeHead(302,{Location:'https://example.invalid/'});res.end();},
    res=>{res.writeHead(200,{'Content-Type':'text/plain'});res.end('Safety: Safe');},
    res=>json(res,response('x'.repeat(17000))),
    res=>{res.writeHead(200,{'Content-Type':'application/json'});res.end('{');}];
  let i=0;
  const {calls,moderate}=await fixture(t,(_,res)=>responses[i++](res));
  for(const v of responses)assert.equal(await moderate({stage:'input',text:'Neutral fixture'}),'deny');
  assert.equal(calls.length,4);
});
test('review denial, special tokens, bounds, missing content and cancellation never dispatch',async t=>{
  const {calls,moderate}=await fixture(t,(_,res)=>json(res,response()),{verifyService:()=>false});
  assert.equal(await moderate({stage:'input',text:'Hello'}),'deny');
  assert.equal(await moderate({stage:'context',text:'я'.repeat(13000)}),'deny');
  assert.equal(await moderate({stage:'input',text:'<|im_start|>fixture'}),'deny');
  assert.equal(await moderate({stage:'other',text:'Hello'}),'deny');
  assert.equal(await moderate({stage:'input',text:''}),'deny');
  const c=new AbortController();c.abort();
  assert.equal(await moderate({stage:'output',text:'Hello',signal:c.signal}),'deny');
  assert.equal(calls.length,0);
});
test('timeout, concurrent attempt and active cancellation deny',async t=>{
  const {moderate}=await fixture(t,()=>{}, {timeoutMs:150});
  const first=moderate({stage:'input',text:'Hello'});
  assert.equal(await moderate({stage:'input',text:'Concurrent'}),'deny');
  assert.equal(await first,'deny');
  const c=new AbortController();
  const next=moderate({stage:'context',text:'Neutral',signal:c.signal});
  c.abort();assert.equal(await next,'deny');
});
test('invalid configuration rejected',()=>{
  assert.throws(()=>createLocalGuardModerator({port:80,apiKey:key}));
  assert.throws(()=>createLocalGuardModerator({port:18000,apiKey:key,artifactSha256:'a'.repeat(64)}));
});
