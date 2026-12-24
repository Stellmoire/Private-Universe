// Operator-only schema upgrade. The previous release must first produce and
// independently verify a private native backup while all writers are stopped.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresWalnutTheme} from './postgres-maintenance.mjs';
let client;
try{
  const confirm=process.env.VELOUR_WALNUT_UPGRADE_CONFIRM;
  const mode=process.env.VELOUR_WALNUT_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit offline confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour walnut theme schema',{...await upgradePostgresWalnutTheme({client,confirm,apply:mode==='apply'})});
}catch{
  console.error('Walnut theme upgrade failed; no partial schema transaction committed. Check offline maintenance prerequisites.');
  process.exitCode=1;
}finally{if(client)await client.end();}
