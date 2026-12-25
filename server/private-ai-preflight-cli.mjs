// #222: no provider calls, no production startup and no writes to the database.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {selectRuntimeBackend} from './postgres-runtime.mjs';
import {inspectPilotReadiness} from './private-ai-preflight.mjs';
let client;
try{
  if(selectRuntimeBackend(process.env)!=='postgresql')throw Error('Explicit PostgreSQL runtime required');
  const raw=process.env.VELOUR_PILOT_TARGET_PHONE_ID;
  if(raw!==undefined&&!/^[1-9][0-9]{0,15}$/.test(raw))throw Error('Invalid target');
  const config=privatePostgresConfig(process.env,{requirePassword:true});
  client=new pg.Client(config);await client.connect();
  const report=await inspectPilotReadiness({client,authorId:process.env.AUTHOR_ID,targetPhoneId:raw===undefined?null:Number(raw),expectedUser:config.user});
  console.log(JSON.stringify(report));
}catch{
  console.error('Pilot readiness check failed closed. Verify database role, registry, schema and private target selection.');
  process.exitCode=1;
}finally{if(client)await client.end();}
