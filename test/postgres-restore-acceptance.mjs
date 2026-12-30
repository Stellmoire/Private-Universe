// Helpers for operator-provisioned disposable fixture restore acceptance.
import assert from 'node:assert/strict';
import {lstatSync,realpathSync,readFileSync,readdirSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {once} from 'node:events';
import {createApp} from '../server/app.mjs';
import {newSession,sessionHash,rolePolicy} from '../server/auth.mjs';


export function validateRestoreFixture(host,source){
  assert(typeof host==='string'&&host.startsWith('/')&&realpathSync(host)===host,'Restore requires canonical private local socket');
  assert(host!==source&&host!==realpathSync(source),'Restore fixture must be independent');
  assert(basename(host)==='socket'&&/^vu-pg\.[A-Za-z0-9]+$/.test(basename(dirname(host))),'Restore fixture path invalid');
  for(const p of [dirname(host),host]){
    const s=lstatSync(p);assert(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o077)===0,'Restore fixture is not private');
  }
  const target=lstatSync(join(host,'.s.PGSQL.5432')),origin=lstatSync(join(source,'.s.PGSQL.5432'));
  assert(target.isSocket()&&origin.isSocket(),'Fixture socket missing');
  assert(target.dev!==origin.dev||target.ino!==origin.ino,'Restore socket must be independent');
  return host;
}
export async function verifyRestoredBundle(source,target){
  const read=(root,name)=>readFileSync(join(root,name));
  const original=JSON.parse(read(source,'manifest.json')),restored=JSON.parse(read(target,'manifest.json'));
  assert.ok([2,3].includes(original.format));
  assert.deepEqual(restored,original,'Restore root manifest differs');
  if(original.format===3)assert.deepEqual(read(source,'migration-history.json'),read(target,'migration-history.json'),'Migration history bytes differ');
  for(const entry of [{key:null,...original.canonical},...original.workspaces]){
    const scope=entry.key===null?'canonical':join('personal',entry.key);
    const a=join(source,scope),b=join(target,scope);
    const manifest=JSON.parse(read(a,'manifest.json'));
    assert.deepEqual(read(a,'manifest.json'),read(b,'manifest.json'));
    for(const table of manifest.tables)
      assert.deepEqual(read(a,join('tables',table.name+'.jsonl')),read(b,join('tables',table.name+'.jsonl')));
    const objects=readdirSync(join(a,'media')).sort();
    assert.deepEqual(readdirSync(join(b,'media')).sort(),objects);
    for(const object of objects)
      assert.deepEqual(read(a,join('media',object)),read(b,join('media',object)));
  }
}

// Only generated fixture content; reused in source, fresh pool and independent
// restored runtime. Never infer an ACL pass from a byte-identical backup.
const editorialFixtureName='Neutral release editorial fixture';
export async function editorialRestoreProbe(store,{seed=null}={}){
  assert.equal(process.env.VELOUR_PG_FIXTURE,'disposable');
  let matches=(await store.phones('author')).filter(p=>p.name===editorialFixtureName);
  if(seed){
    assert.equal(matches.length,0);
    const id=await store.createPhone(editorialFixtureName);
    const open=await store.createAlbum(id,'Neutral shared illustration',false);
    const closed=await store.createAlbum(id,'Neutral restricted illustration',true);
    for(const album of [open,closed]){
      assert.ok((await store.savePhoto(album,seed.image,seed.info,{confirmedSha:seed.info.sha})).id);
    }
    matches=(await store.phones('author')).filter(p=>p.name===editorialFixtureName);
  }
  assert.equal(matches.length,1);
  const phone=matches[0].id,albums=await store.albums(phone,'author');
  assert.equal(albums.length,2);
  const open=albums.find(a=>!a.restricted),closed=albums.find(a=>a.restricted);
  assert.ok(open&&closed&&open.cover_id&&closed.cover_id);
  const fields={
    biography:'## Neutral chapter\n\nNeutral biography.\n\n[[photo:'+open.cover_id+']]\nShared fixture caption\n\n[[photo:'+closed.cover_id+']]\nRestricted fixture caption',
    relationships:'## Neutral group\n\nFixture person — Fixture role\n[[portrait:'+open.cover_id+']]'
  };
  const author=newSession(),reader=newSession(),roles=rolePolicy('111111',['222222']);
  const sessions=new Map([[sessionHash(author),'111111'],[sessionHash(reader),'222222']]);
  let origin,readerActive=true;
  const server=createApp({store:{...store,session:async hash=>sessions.get(hash),
    createSession:()=>{throw Error('No session writes in readback fixture');}},
    botId:'12345678',roleFor:id=>id==='222222'&&!readerActive?null:roles(id),
    origin:()=>origin,verifyData:()=>{throw Error('No login in readback fixture');},now:()=>1800000000});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const path='/api/phones/'+phone+'/dossier';
  const request=(url,token,body)=>fetch(origin+url,{
    headers:{...(token?{Cookie:'__Host-pu='+token}:{}),...(body?{Origin:origin,'Content-Type':'application/json'}:{})},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
  const read=async token=>{const r=await request(path,token);assert.equal(r.status,200);return r.json();};
  try{
    if(seed){
      assert.equal((await request(path,reader,{fields,published:true})).status,403);
      assert.equal((await request(path,author,{fields,published:false})).status,200);
      assert.equal((await read(reader)).dossier,null);
      assert.equal((await request(path,author,{fields,published:true})).status,200);
    }
    assert.equal((await request(path)).status,401);
    const visible=await read(reader);
    assert.deepEqual((await read(author)).dossier.fields,fields);
    assert.deepEqual(visible.dossierMedia,[{id:open.cover_id,album_id:open.id}]);
    assert.ok(visible.dossier.fields.biography.includes('Shared fixture caption'));
    assert.ok(!JSON.stringify(visible).includes('Restricted fixture caption'));
    assert.ok(!visible.dossier.fields.biography.includes('[[photo:'+closed.cover_id+']]'));
    assert.equal((await request('/api/albums/'+closed.id+'/photos/'+closed.cover_id+'/thumbnail',reader)).status,404);
    readerActive=false;
    assert.equal((await request(path,reader)).status,401);
    assert.equal((await request(path,author)).status,200);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}
