// Operator-only. Stop writers and verify a restorable native backup with the
// previous release before applying this coordinated schema/code upgrade.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresCharacterStorage} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_CHARACTER_UPGRADE_CONFIRM;
  const mode=process.env.VELOUR_CHARACTER_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit offline confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour character storage schema',await upgradePostgresCharacterStorage({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Character storage upgrade failed. Verify offline maintenance prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
