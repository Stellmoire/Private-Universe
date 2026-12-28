// Offline read-only planning entrypoint. No HTTP, write mode, remote database,
// user-selected SQL, or production deployment authority.
import pg from 'pg';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {readOfflineMigrationPlan} from './postgres-migration-plan.mjs';

try{
  if(process.argv.length!==3||process.argv[2]!=='--check'||process.getuid?.()===0)
    throw Error('Explicit non-root check required');
  if(process.env.PGOPTIONS)throw Error('Ambient PostgreSQL options unsupported');
  const config=privatePostgresConfig(process.env,{requirePassword:true});
  const pool=new pg.Pool({...config,max:1,allowExitOnIdle:true});
  let report;
  try{report=await readOfflineMigrationPlan(pool);}
  finally{await pool.end();}
  console.log(JSON.stringify(report));
  if(report.decision==='hold')process.exitCode=2;
}catch{
  console.error('MIGRATION_PLAN_HOLD');
  process.exitCode=2;
}
