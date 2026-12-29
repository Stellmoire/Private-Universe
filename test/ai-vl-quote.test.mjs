import test from 'node:test';
import assert from 'node:assert/strict';
import {createVLQuoteContract} from '../server/ai-vl-quote.mjs';

const binding={workspaceKey:'a'.repeat(64),characterWorkspaceKey:'a'.repeat(64),
 phoneId:7,characterVersion:1,definitionSha256:'c'.repeat(64),profileId:'fixture-model',
 sessionId:'fixture-session',sessionRevision:2,requestId:'fixture-turn',
 payloadSha256:'d'.repeat(64)};
const grant={workspaceKey:binding.workspaceKey,characterWorkspaceKey:binding.characterWorkspaceKey,
 phoneId:7,characterVersion:1,definitionSha256:binding.definitionSha256,
 profileId:binding.profileId,revision:1,mode:'paid',enabled:true};
const tariff={profileId:binding.profileId,revision:3,priceVL:2,enabled:true};
const denied=fn=>assert.throws(fn,/^Error: vl_quote_unavailable$/);
function fixture(){
 let time=1800000000;
 const contract=createVLQuoteContract({signingKey:Buffer.alloc(32,7),now:()=>time,ttlSeconds:120});
 const input={binding,grant,tariff};
 const offer=contract.issue(input);
 return {contract,input,offer,verify:overrides=>contract.verify({offer,...input,...overrides}),at:t=>{time=t}};
}
test('paid quote is exact, immutable, integer VL and signature survives JSON roundtrip',()=>{
 const f=fixture(),q=f.offer.quote;
 assert.equal(q.currency,'VL');assert.equal(q.priceVL,2);assert.equal(q.mode,'paid');
 assert.equal(q.expiresAt-q.issuedAt,120);assert.ok(Object.isFrozen(q.binding));
 assert.deepEqual(f.verify({offer:JSON.parse(JSON.stringify(f.offer))}),q);
});
test('free entitlement must be explicit, not a zero paid tariff or missing grant',()=>{
 const {contract,input}=fixture();
 const free={...grant,mode:'free',revision:2};
 const offer=contract.issue({...input,grant:free});
 assert.equal(offer.quote.priceVL,0);
 assert.equal(contract.verify({...input,offer,grant:free}).mode,'free');
 for(const priceVL of [0,-1,0.5,NaN,Infinity,'2',1000000001])
   denied(()=>contract.issue({...input,tariff:{...tariff,priceVL}}));
 for(const g of [null,undefined,{...grant,mode:'unknown'},{...grant,enabled:false}])
   denied(()=>contract.issue({...input,grant:g}));
});
test('quote is bound to the exact workspace, approved character, session and turn payload',()=>{
 const f=fixture();
 for(const patch of [{workspaceKey:'e'.repeat(64)},{characterWorkspaceKey:'e'.repeat(64)},
  {phoneId:8},{characterVersion:2},{definitionSha256:'e'.repeat(64)},{profileId:'other'},
  {sessionId:'other'},{sessionRevision:3},{requestId:'other'},{payloadSha256:'e'.repeat(64)}]){
   denied(()=>f.verify({binding:{...binding,...patch}}));
 }
 denied(()=>f.contract.issue({...f.input,binding:{...binding,clientPriceVL:0}}));
});
test('tampering or another signing key fails closed',()=>{
 const f=fixture();
 for(const patch of [{priceVL:1},{currency:'USD'},{mode:'free',priceVL:0},
  {expiresAt:f.offer.quote.expiresAt+1},{tariffRevision:4},{grantRevision:2},
  {binding:{...binding,requestId:'changed'}}]){
   denied(()=>f.verify({offer:{...f.offer,quote:{...f.offer.quote,...patch}}}));
 }
 denied(()=>f.verify({offer:{...f.offer,signature:'0'.repeat(64)}}));
 denied(()=>f.verify({offer:{...f.offer,signature:'not-a-signature'}}));
 const other=createVLQuoteContract({signingKey:Buffer.alloc(32,8),now:()=>1800000000});
 denied(()=>other.verify({offer:f.offer,...f.input}));
});
test('current authority is required: revoke, tariff update or changed approved version rejects old quote',()=>{
 const f=fixture();
 for(const g of [{...grant,enabled:false},{...grant,revision:2},{...grant,mode:'free'},
  {...grant,characterVersion:2},{...grant,workspaceKey:'f'.repeat(64)}])
    denied(()=>f.verify({grant:g}));
 for(const t of [{...tariff,enabled:false},{...tariff,revision:4},{...tariff,priceVL:3}])
    denied(()=>f.verify({tariff:t}));
});
test('expiry is exclusive, future quotes are rejected, invalid clock and TTL fail closed',()=>{
 const f=fixture();
 f.at(f.offer.quote.expiresAt-1);assert.equal(f.verify().priceVL,2);
 f.at(f.offer.quote.expiresAt);denied(()=>f.verify());
 f.at(f.offer.quote.issuedAt-1);denied(()=>f.verify());
 denied(()=>createVLQuoteContract({signingKey:Buffer.alloc(32),ttlSeconds:301}));
 denied(()=>createVLQuoteContract({signingKey:Buffer.alloc(16)}));
});
test('quote verification is not a debit or a one-use reservation',()=>{
 const f=fixture();
 // The durable orchestration layer must enforce exactly-once use. This
 // stateless contract intentionally does not claim to prevent replay.
 assert.deepEqual(f.verify(),f.verify());
});

test('canonical null target and own personal target are distinct; foreign private target rejected',()=>{
 const f=fixture();
 const canonical={...binding,characterWorkspaceKey:null};
 const canonicalGrant={...grant,characterWorkspaceKey:null};
 const offer=f.contract.issue({binding:canonical,grant:canonicalGrant,tariff});
 assert.equal(f.contract.verify({offer,binding:canonical,grant:canonicalGrant,tariff}).binding.characterWorkspaceKey,null);
 denied(()=>f.contract.verify({offer,binding,grant,tariff}));
 const foreign={...binding,characterWorkspaceKey:'b'.repeat(64)};
 denied(()=>f.contract.issue({binding:foreign,grant:{...grant,characterWorkspaceKey:foreign.characterWorkspaceKey},tariff}));
});
