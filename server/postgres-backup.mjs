// Offline native backup entrypoint. Never modifies the database or live files.
import pg from 'pg';
import {basename} from 'node:path';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {backupPostgres} from './postgres-maintenance.mjs';
process.umask(0o077);
let client;
try{
  if(process.env.VELOUR_BACKUP_CONFIRM!=='velour-offline-maintenance')throw Error('Explicit offline confirmation required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  const {output,...counts}=await backupPostgres({client,mediaRoot:process.env.VELOUR_MEDIA_ROOT,
    backupRoot:process.env.BACKUP_DIR,confirm:process.env.VELOUR_BACKUP_CONFIRM});
  console.log('Offline Velour PostgreSQL backup verified',{bundle:basename(output),...counts});
}catch{
  console.error('Offline PostgreSQL backup failed; verify dedicated connection, private paths and stopped writers.');
  process.exitCode=1;
}finally{if(client)await client.end();}
