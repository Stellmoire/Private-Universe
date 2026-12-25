// Operator-only. Stop writers and verify a restorable prior-release backup.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresMemoryStorage} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_MEMORY_UPGRADE_CONFIRM,mode=process.env.VELOUR_MEMORY_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour memory schema',await upgradePostgresMemoryStorage({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Memory storage upgrade failed. Verify offline prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
