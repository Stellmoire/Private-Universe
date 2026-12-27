// Operator-only: verified independent recovery and stopped writers required.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresDossierTranslations} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_DOSSIER_UPGRADE_CONFIRM,mode=process.env.VELOUR_DOSSIER_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit offline confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour dossier translation schema',await upgradePostgresDossierTranslations({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Dossier translation upgrade failed. Verify offline recovery prerequisites and schema state.');
  process.exitCode=1;
}finally{if(client)await client.end();}
