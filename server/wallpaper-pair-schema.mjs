export const wallpaperPairName='phone_wallpaper_pairs';
export const wallpaperPairTable={
  columns:[['phone_id','integer'],['selection','text']],
  ddl:`CREATE TABLE phone_wallpaper_pairs (
    phone_id BIGINT PRIMARY KEY,
    selection TEXT NOT NULL CHECK(octet_length(selection)<=1024 AND jsonb_typeof(selection::jsonb) IN ('object','null')),
    migration_rowid BIGINT UNIQUE
  )`
};
export const wallpaperPairFK='ALTER TABLE phone_wallpaper_pairs ADD CONSTRAINT phone_wallpaper_pair_phone_fk FOREIGN KEY(phone_id) REFERENCES phones(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED';

// The only supported canonical expansion. Read-only catalog attestation.
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const sameNames=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
export async function assertWallpaperPairTable(client,schemaName){
  assert(schemaName==='vu_canonical','Unexpected wallpaper pair schema');
  const columns=(await client.query('SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[schemaName,wallpaperPairName])).rows;
  assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type+':'+r.is_nullable),['phone_id:bigint:NO','selection:text:NO','migration_rowid:bigint:YES']),'Unexpected wallpaper pair columns');
  const constraints=(await client.query("SELECT c.contype AS type,c.convalidated AS valid,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2",[schemaName,wallpaperPairName])).rows;
  assert(constraints.filter(c=>['p','f','u','c'].includes(c.type)).length===4&&constraints.every(c=>c.valid)&&
    constraints.some(c=>c.type==='p'&&c.definition==='PRIMARY KEY (phone_id)')&&
    constraints.some(c=>c.type==='f'&&c.definition==='FOREIGN KEY (phone_id) REFERENCES vu_canonical.phones(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED')&&
    constraints.some(c=>c.type==='u'&&c.definition==='UNIQUE (migration_rowid)')&&
    constraints.some(c=>c.type==='c'&&c.definition.includes('octet_length(selection) <= 1024')&&c.definition.includes('jsonb_typeof')),'Unexpected wallpaper pair constraints');
}

// Native format-2 restore must preserve whether this additive table existed.
export function restoreWallpaperPairTable(manifest,personal){
  return !personal&&(manifest.format!==2||manifest.tables.some(t=>t.name===wallpaperPairName));
}
