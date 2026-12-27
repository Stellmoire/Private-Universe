// #278: canonical operator policy history; no runtime installation here.
import {MAX_POLICY_BYTES,MAX_POLICY_REVISIONS,decodeAIPolicyHistory,encodeAIPolicy} from './ai-access-policy.mjs';
export const aiAccessPolicyName='ai_access_policy_versions';
export const aiAccessPolicyTable={
  columns:[['revision','integer'],['state','text'],['state_sha','text']],
  ddl:`CREATE TABLE ai_access_policy_versions (
    revision BIGINT PRIMARY KEY CHECK(revision BETWEEN 1 AND ${MAX_POLICY_REVISIONS}),
    state TEXT NOT NULL CHECK(octet_length(state) BETWEEN 1 AND ${MAX_POLICY_BYTES} AND jsonb_typeof(state::jsonb)='object'),
    state_sha TEXT NOT NULL CHECK(state_sha ~ '^[a-f0-9]{64}$'),
    migration_rowid BIGINT UNIQUE
  )`
};
const need=(ok,code='ai_policy_unavailable')=>{if(!ok)throw Error(code);};
const query='SELECT revision,state,state_sha FROM ai_access_policy_versions ORDER BY revision LIMIT '+(MAX_POLICY_REVISIONS+1);
const key=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function legacyAIPolicyExpected(expected,actual,personal){
  if(personal){need(!actual.includes(aiAccessPolicyName));return expected;}
  return actual.includes(aiAccessPolicyName)?expected:expected.filter(n=>n!==aiAccessPolicyName);
}
// For backup/restore and offline migration; pg returns BIGINT as decimal text.
export async function validatePostgresAIPolicyHistory({client}){
  const result=await client.query(query.replace('FROM ai_access_policy_versions','FROM vu_canonical.ai_access_policy_versions'));
  return decodeAIPolicyHistory(result.rows.map(row=>({...row,revision:Number(row.revision)})));
}
// Internal repository only. read/write must be supplied by the canonical
// PostgreSQL transaction wrapper. Authorization is a trusted closure bound
// to the authenticated operator; it is checked again inside each transaction.
// No client-controlled role, and no policy read endpoint exposed.
export function createPostgresAIPolicy({read,write,authorize}={}){
  need(typeof read==='function'&&typeof write==='function'&&typeof authorize==='function');
  async function allowed(){need(await authorize()===true,'ai_policy_forbidden');}
  async function history(q){return decodeAIPolicyHistory(await q.all(query));}
  return Object.freeze({
    async current(){return read(async q=>{await allowed();return history(q);});},
    async replace({expectedRevision,policy}={}){
      need(Number.isSafeInteger(expectedRevision)&&expectedRevision>=0&&expectedRevision<MAX_POLICY_REVISIONS,'ai_policy_conflict');
      const encoded=encodeAIPolicy(policy);
      // Reserve the final history slot for a full deny-all policy. Exhaustion
      // must not prevent an operator from revoking all shared AI access.
      if(expectedRevision===MAX_POLICY_REVISIONS-1){
        const p=JSON.parse(encoded.state);
        need(p.users.length===0&&p.grants.length===0&&p.tariffs.length===0,'ai_policy_history_exhausted');
      }
      return write(async q=>{
        await allowed();
        const current=await history(q);
        need(current.revision===expectedRevision,'ai_policy_conflict');
        // Entitlements only reference provisioned personal workspaces.
        const users=JSON.parse(encoded.state).users;
        const spaces=await q.all('SELECT workspace_key FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL ORDER BY workspace_key LIMIT 33');
        need(spaces.length<=32&&spaces.every(x=>key(x.workspace_key))&&new Set(spaces.map(x=>x.workspace_key)).size===spaces.length);
        const registered=new Set(spaces.map(x=>x.workspace_key));
        need(users.every(u=>registered.has(u.workspaceKey)),'ai_policy_invalid_workspace');
        await allowed();
        const revision=expectedRevision+1;
        need(await q.run('INSERT INTO ai_access_policy_versions(revision,state,state_sha) VALUES($1,$2,$3)',revision,encoded.state,encoded.sha256)===1);
        return decodeAIPolicyHistory([...(await q.all(query))]);
      });
    }
  });
}
