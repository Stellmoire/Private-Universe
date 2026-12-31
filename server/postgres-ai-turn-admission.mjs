// #278: internal reservation-only slice. No provider, wallet or HTTP route.
// The repository must supply one transaction holding global budget, canonical
// admission and personal workspace locks, in that order. Never dispatch
// from this receipt: journal installation, current consent revalidation,
// dispatch ownership and terminal recovery remain separate gates.
import {createHash} from 'node:crypto';
import {validId} from './auth.mjs';
import {DialogueError} from './dialogue-engine.mjs';
import {createPostgresAISessions} from './postgres-ai-sessions.mjs';
import {createPostgresDialogueStorage,DIALOGUE_MAX_BYTES} from './postgres-dialogue-storage.mjs';
import {createPostgresAIBudget} from './postgres-ai-budget.mjs';
import {readSharedAIAccounting} from './postgres-shared-ai-budget.mjs';
import {AI_BUDGET_MAX_MICROS} from './ai-budget-schema.mjs';
import {createSharedTurnJournal,createSharedTurnRecord,normalizeSharedConsent,normalizeSharedProviderAudience} from './shared-ai-turn-journal.mjs';
const fail=code=>{throw new DialogueError(code);};
const amount=v=>Number.isSafeInteger(v)&&v>0&&v<=AI_BUDGET_MAX_MICROS;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const digest=v=>createHash('sha256').update(v,'utf8').digest('hex');
const size=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

export function createPostgresAITurnAdmission({userId,guard,writeAdmission,quoteContract,globalLimitMicros,ceilingMicros,providerAudience=null}={}){
  if(!validId(userId)||typeof guard!=='function'||typeof writeAdmission!=='function'||
    typeof quoteContract?.verify!=='function'||!amount(globalLimitMicros)||!amount(ceilingMicros)||
    ceilingMicros>globalLimitMicros)fail('invalid_configuration');
  // These limits are trusted operator-side inputs, never browser fields.
  const verify=quoteContract.verify.bind(quoteContract);
  const audience=providerAudience===null?null:normalizeSharedProviderAudience(providerAudience);
  const scope=digest('velour-personal-v1:'+userId);
  async function check(q){if(await guard(userId,q)!==true)fail('forbidden');}
  const operations={
    async reserve(input){
      if(!exact(input,audience===null?['turn','offer']:['turn','offer','consent']))fail('invalid_request');
      // Internal-only bounded input. The existing preflight validates every
      // turn field and the quote contract validates the exact signed offer.
      let d;try{if(size(input)>65536)fail('invalid_request');d=structuredClone(input);}catch{fail('invalid_request');}
      const consent=audience===null?null:normalizeSharedConsent(d.consent);
      if(consent&&JSON.stringify(consent.audience)!==JSON.stringify(audience))fail('invalid_consent');
      await check();
      return writeAdmission(async q=>{
        await check(q);
        const same=fn=>fn(q);
        const sessions=createPostgresAISessions({userId,guard:(id,inner)=>guard(id,inner??q),
          read:same,write:()=>fail('disabled'),writeAdmission:()=>fail('disabled')});
        const prepared=audience===null?await sessions.prepareTurn(d.turn):
          await sessions.prepareTurnContext({turn:d.turn,consentVersion:consent.version});
        const {binding,grant,tariff,limitMicros}=prepared;
        function currentQuote(){
          let quote;try{quote=verify({offer:d.offer,binding,grant,tariff});}catch{fail('quote_unavailable');}
          if(quote?.mode!=='free'||quote.priceVL!==0)fail('wallet_unavailable');
          return quote;
        }
        const quote=currentQuote();
        const localLimit=Math.min(limitMicros,globalLimitMicros);
        if(ceilingMicros>localLimit)fail('budget_unavailable');
        const storage=createPostgresDialogueStorage({key:scope,read:same,write:same});
        const state=await storage.load(scope,binding.sessionId);
        if(!state||state.revision!==binding.sessionRevision||state.pending)fail('conflict');
        const next={...state,revision:state.revision+1,
          attempts:[...state.attempts,{requestId:binding.requestId,textHash:binding.payloadSha256,status:'pending'}],
          pending:{requestId:binding.requestId}};
        // Reserve storage room before reserving money. Same conservative
        // worst-case escaped output bound as the existing dialogue engine.
        if(size(next)+size({requestId:binding.requestId,user:d.turn.text,assistant:'\u0001'.repeat(8192)})+1024>DIALOGUE_MAX_BYTES)fail('session_limit');
        const requestId=digest(JSON.stringify(['velour-shared-reservation-v1',scope,binding.sessionId,binding.requestId]));
        const journal=audience===null?null:createSharedTurnJournal({scope,q});
        const entry=journal===null?null:createSharedTurnRecord({prepared,consent,audience,quote,
          signature:d.offer.signature,reservationId:requestId,ceilingMicros});
        if(journal)await journal.requireInstalled();
        const budget=createPostgresAIBudget({read:same,write:same,key:scope,currency:'USD',limitMicros:localLimit,
          async admitReservation(inner,args){
            if(inner!==q||args.scopeId!==scope||args.requestId!==requestId||args.ceilingMicros!==ceilingMicros)fail('forbidden');
            const global=await readSharedAIAccounting(q);
            return global.outstanding===0&&global.usedMicros<=globalLimitMicros&&ceilingMicros<=globalLimitMicros-global.usedMicros;
          }});
        await check(q);currentQuote();
        if(!await budget.reserve({scopeId:scope,requestId,profileId:binding.profileId,ceilingMicros}))fail('budget_unavailable');
        // Throw rather than return false: failure rolls back every write.
        if(!await storage.compareAndSwap(scope,binding.sessionId,state.revision,next))fail('conflict');
        if(journal)await journal.insert(entry);
        await check(q);currentQuote();
        return Object.freeze({sessionId:binding.sessionId,revision:next.revision,requestId:binding.requestId,
          reservationId:requestId,ceilingMicros,dispatchAllowed:false,recoveryRequired:true,
          ...(entry?{journalSha256:entry.recordSha256}: {})});
      });
    },
    // Conservative one-shot fence, NOT the future network executor. The
    // existing uncertain outcome intentionally prevents any auto-release,
    // re-dispatch or new reservation until verified offline reconciliation.
    ...(audience===null?{}:{async fenceReserved(input){return validateReserved(input,true);},
      async prepareReservedExecution(input){return validateReserved(input,false);},
      async readReservedAccounting(input){
        if(!exact(input,['reservationId','journalSha256'])||!hex(input.reservationId)||!hex(input.journalSha256))fail('invalid_request');
        const {reservationId,journalSha256}=input;
        await check();
        return writeAdmission(async q=>{
          await check(q);
          const journal=createSharedTurnJournal({scope,q});await journal.requireInstalled();
          const saved=await journal.load(reservationId);
          if(saved.recordSha256!==journalSha256||JSON.stringify(saved.record.audience)!==JSON.stringify(audience))fail('invalid_consent');
          const hold=await q.one('SELECT profile_id,currency,ceiling_micros,status FROM ai_budget_requests WHERE request_id=$1',reservationId);
          if(!hold||hold.currency!=='USD'||hold.profile_id!==audience.profileId||hold.ceiling_micros!==saved.record.ceilingMicros)fail('execution_unavailable');
          await check(q);
          return Object.freeze({scope,reservationId,journalSha256,status:hold.status,ceilingMicros:hold.ceiling_micros,profileId:hold.profile_id});
        });
      }})
  };
  return Object.freeze(operations);
  async function validateReserved(input,mutate){
      if(!exact(input,['turn','offer','consent','reservationId','journalSha256'])||
        !hex(input.reservationId)||!hex(input.journalSha256))fail('invalid_request');
      let d;try{if(size(input)>65536)fail('invalid_request');d=structuredClone(input);}catch{fail('invalid_request');}
      const consent=normalizeSharedConsent(d.consent);
      if(JSON.stringify(consent.audience)!==JSON.stringify(audience))fail('invalid_consent');
      await check();
      return writeAdmission(async q=>{
        await check(q);
        const same=fn=>fn(q);
        const sessions=createPostgresAISessions({userId,guard:(id,inner)=>guard(id,inner??q),
          read:same,write:()=>fail('disabled'),writeAdmission:()=>fail('disabled')});
        const prepared=await sessions.prepareReservedTurnContext({turn:d.turn,consentVersion:consent.version});
        const {binding,grant,tariff,limitMicros}=prepared;
        function currentQuote(){
          let quote;try{quote=verify({offer:d.offer,binding,grant,tariff});}catch{fail('quote_unavailable');}
          if(quote?.mode!=='free'||quote.priceVL!==0)fail('wallet_unavailable');
          return quote;
        }
        const quote=currentQuote(),localLimit=Math.min(limitMicros,globalLimitMicros);
        if(ceilingMicros>localLimit)fail('budget_unavailable');
        const journal=createSharedTurnJournal({scope,q});
        await journal.requireInstalled();
        const saved=await journal.load(d.reservationId);
        const expected=createSharedTurnRecord({prepared,consent,audience,quote,
          signature:d.offer.signature,reservationId:d.reservationId,ceilingMicros});
        if(saved.recordSha256!==d.journalSha256||saved.recordSha256!==expected.recordSha256||
          saved.encoded!==expected.encoded)fail('invalid_consent');
        const hold=await q.one('SELECT profile_id,currency,ceiling_micros,status FROM ai_budget_requests WHERE request_id=$1',d.reservationId);
        if(!hold||hold.profile_id!==binding.profileId||hold.currency!=='USD'||
          hold.ceiling_micros!==ceilingMicros||hold.status!=='pending')fail('execution_unavailable');
        const budget=createPostgresAIBudget({read:same,write:same,key:scope,currency:'USD',limitMicros:localLimit});
        const local=await budget.status(),global=await readSharedAIAccounting(q);
        if(local.outstanding!==1||local.heldMicros!==ceilingMicros||local.usedMicros>localLimit||
          global.outstanding!==1||global.heldMicros!==ceilingMicros||global.usedMicros>globalLimitMicros)fail('budget_unavailable');
        await check(q);currentQuote();
        if(!mutate)return Object.freeze({scope,reservationId:d.reservationId,journalSha256:saved.recordSha256,
          encoded:saved.encoded,messages:prepared.context.messages,dispatchAllowed:false});
        // budget.settle supports idempotent uncertain repeats in isolation;
        // the locked pending-only check above forbids a second fence receipt.
        if(!await budget.settle({scopeId:scope,requestId:d.reservationId,profileId:binding.profileId,outcome:'uncertain'}))fail('execution_unavailable');
        await check(q);currentQuote();
        return Object.freeze({reservationId:d.reservationId,journalSha256:saved.recordSha256,
          sessionId:binding.sessionId,revision:binding.sessionRevision+1,requestId:binding.requestId,
          status:'uncertain',dispatchAllowed:false,recoveryRequired:true});
      });
  }
}
