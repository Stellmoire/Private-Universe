// Operator only: independently restored backup and stopped writers required.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {upgradePostgresWallpaperPairs} from './postgres-maintenance.mjs';
process.umask(0o077);
let client;
try{
  const confirm=process.env.VELOUR_WALLPAPER_UPGRADE_CONFIRM,mode=process.env.VELOUR_WALLPAPER_UPGRADE_MODE;
  if(confirm!=='velour-offline-maintenance'||!['check','apply'].includes(mode))throw Error('Explicit offline confirmation and mode required');
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  console.log('Velour canonical wallpaper pair schema',await upgradePostgresWallpaperPairs({client,confirm,apply:mode==='apply'}));
}catch{
  console.error('Wallpaper pair schema upgrade failed closed; verify offline recovery prerequisites.');
  process.exitCode=1;
}finally{if(client)await client.end();}
