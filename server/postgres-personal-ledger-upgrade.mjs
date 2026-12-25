// Reviewed, operator-only additive PostgreSQL personal encrypted ledger schema upgrade.
// Stop all app writers and obtain a verified independent recovery copy first.
// No schema changes at startup or through the public HTTP application.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresPersonalLedger} from './postgres-maintenance.mjs';
process.umask(0o077);
let client;
try{
  const confirm=process.env.VELOUR_PERSONAL_LEDGER_UPGRADE_CONFIRM;
  const mode=process.env.VELOUR_PERSONAL_LEDGER_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))
    throw Error('Explicit offline confirmation and check/apply mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour personal ledger schema',
    await upgradePostgresPersonalLedger({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Personal ledger upgrade failed; no partial schema transaction committed. Verify offline recovery prerequisites.');
  process.exitCode=1;
}finally{if(client)await client.end();}
