// Offline operator-only migration; verified backup and stopped writers required.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresLoreStorage} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_LORE_UPGRADE_CONFIRM,mode=process.env.VELOUR_LORE_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour lore schema',await upgradePostgresLoreStorage({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Lore storage upgrade failed. Verify offline prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
