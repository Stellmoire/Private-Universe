// Explicit Velour-only local connection. No ambient service, URL or TCP host.
import {constants,openSync,closeSync,readFileSync,fstatSync,lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';

const assert=(ok,message)=>{if(!ok)throw Error(message);};
export function privatePostgresConfig(env,{requirePassword=false}={}){
  const host=env.PGHOST,port=Number(env.PGPORT??5432),user=env.PGUSER;
  assert(env.PGDATABASE==='velour'&&typeof user==='string'&&
    /^[a-z][a-z0-9_]{0,62}$/.test(user)&&user!=='postgres'&&
    typeof host==='string'&&isAbsolute(host)&&realpathSync(host)===host,
    'Explicit private Velour connection required');
  assert(!env.DATABASE_URL&&!env.PGSERVICE&&!env.PGSERVICEFILE&&!env.PGPASSFILE&&
    !env.PGPASSWORD,'Ambient database credentials not supported');
  assert(Number.isInteger(port)&&port>=1&&port<=65535,'Invalid local PostgreSQL port');
  const dir=lstatSync(host);
  assert(dir.isDirectory()&&dir.uid===process.getuid()&&(dir.mode&0o077)===0,
    'Private local PostgreSQL socket directory required');
  assert(lstatSync(join(host,'.s.PGSQL.'+port)).isSocket(),'Existing local PostgreSQL socket required');
  let password;
  const path=env.PGPASSWORD_FILE;
  if(path){
    assert(isAbsolute(path)&&realpathSync(path)===path,'Private password file required');
    const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const st=fstatSync(fd);
      assert(st.isFile()&&st.uid===process.getuid()&&(st.mode&0o077)===0&&st.size>0&&st.size<=1024,
        'Private password file required');
      password=readFileSync(fd,'utf8').replace(/\r?\n$/,'');
      assert(password.length>=16&&!/[\x00-\x1f\x7f]/.test(password),'Invalid password file');
    }finally{closeSync(fd);}
  }
  assert(!requirePassword||password,'Protected PostgreSQL password file required');
  return {host,port,user,database:'velour',password:password??null,ssl:false,
    connectionTimeoutMillis:5000};
}
