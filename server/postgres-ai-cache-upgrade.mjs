// Offline operator-only migration; no provider call or budget modification.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresAICache} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_AI_CACHE_UPGRADE_CONFIRM,mode=process.env.VELOUR_AI_CACHE_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour AI cache schema',await upgradePostgresAICache({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('AI cache upgrade failed. Verify offline prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
