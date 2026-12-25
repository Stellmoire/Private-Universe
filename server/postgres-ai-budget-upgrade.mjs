// Offline operator-only migration. No online budget repair or paid calls.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresAIBudget} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_AI_BUDGET_UPGRADE_CONFIRM,mode=process.env.VELOUR_AI_BUDGET_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour AI budget schema',await upgradePostgresAIBudget({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('AI budget upgrade failed. Verify offline prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
