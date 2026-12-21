import { realpathSync,mkdirSync } from 'node:fs';
import { resolve,relative,isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validId,rolePolicy } from './auth.mjs';
import { openStore,GiB } from './store.mjs';
import { createApp } from './app.mjs';

function main(){
  process.umask(0o077);
  const botId=process.env.TELEGRAM_BOT_ID,author=process.env.AUTHOR_ID;
  if(!validId(botId))throw new Error('Configure TELEGRAM_BOT_ID');
  const origin=process.env.APP_ORIGIN;
  if(!origin || !origin.startsWith('https://') || new URL(origin).origin!==origin)throw new Error('Configure an HTTPS APP_ORIGIN');
  const roleFor=rolePolicy(author,(process.env.READER_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
  const location=process.env.DATA_DIR;
  if(!location||!isAbsolute(location))throw new Error('Configure absolute DATA_DIR outside the checkout');
  mkdirSync(location,{recursive:true,mode:0o700});
  const data=realpathSync(location),root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  const rel=relative(root,data);
  if(!rel||(!rel.startsWith('../')&&!isAbsolute(rel)))throw new Error('DATA_DIR must be outside the checkout');
  const bind=process.env.BIND_HOST||'127.0.0.1';
  if(!['127.0.0.1','0.0.0.0'].includes(bind))throw new Error('Invalid bind host');
  const port=Number(process.env.PORT||8780);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid port');
  const quota=Number(process.env.MEDIA_QUOTA_GIB||10),reserve=Number(process.env.MIN_FREE_GIB||10);
  if(!Number.isInteger(quota)||quota<1||quota>1024||!Number.isInteger(reserve)||reserve<1||reserve>1024)throw new Error('Invalid storage limits');
  const store=openStore(resolve(data),{quotaBytes:quota*GiB,reserveBytes:reserve*GiB});
  const server=createApp({store,botId,roleFor,origin});
  server.listen(port,bind,()=>console.log('Private Universe listening'));
  process.once('SIGTERM',()=>server.close(()=>store.close()));
}
try{main();}catch{console.error('Startup failed: check runtime configuration and private data directory.');process.exitCode=1;}
