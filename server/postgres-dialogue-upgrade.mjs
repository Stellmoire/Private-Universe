// Operator-only coordinated schema upgrade, with writers stopped and verified backup.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresDialogueStorage} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_DIALOGUE_UPGRADE_CONFIRM;
  const mode=process.env.VELOUR_DIALOGUE_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit offline confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour dialogue storage schema',await upgradePostgresDialogueStorage({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Dialogue storage upgrade failed. Verify offline maintenance prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
