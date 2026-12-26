// Operator-only. Stop writers and verify independently restorable backup.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresInterlocutors} from './postgres-maintenance.mjs';
process.umask(0o077);
let client;
try{
  const confirm=process.env.VELOUR_INTERLOCUTOR_UPGRADE_CONFIRM,mode=process.env.VELOUR_INTERLOCUTOR_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit offline confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour interlocutor schema',await upgradePostgresInterlocutors({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Interlocutor upgrade failed closed; verify offline prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
