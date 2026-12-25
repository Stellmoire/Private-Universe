// #159/#171: single operator-only atomic additive schema release.
// Stop all writers; independently back up and restore real originals first.
// No startup/HTTP/CI deployment path may execute this migration automatically.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresReleaseSchemas} from './postgres-maintenance.mjs';
process.umask(0o077);
let client;
try{
  const confirm=process.env.VELOUR_RELEASE_SCHEMA_CONFIRM;
  const mode=process.env.VELOUR_RELEASE_SCHEMA_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))
    throw Error('Explicit offline release confirmation and check/apply mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour joint personal + character schema',
    await upgradePostgresReleaseSchemas({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Joint release upgrade failed closed; no partial schema transaction committed.');
  process.exitCode=1;
}finally{if(client)await client.end();}
