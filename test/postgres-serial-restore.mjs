// Operator/developer synthetic test helper; never imported by the application.
import assert from 'node:assert/strict';
import {lstatSync,realpathSync,readdirSync,mkdirSync} from 'node:fs';
import {basename,join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

export function serialRoot(){
  const root=process.env.VELOUR_SERIAL_RESTORE_ROOT;
  assert(process.env.VELOUR_PG_FIXTURE==='disposable'&&
    typeof root==='string'&&isAbsolute(root)&&realpathSync(root)===root&&
    /^vu-restore-fixture-[A-Za-z0-9]+$/.test(basename(root)),'Explicit private synthetic restore root required');
  const st=lstatSync(root);
  assert(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o077)===0,'Private synthetic restore root required');
  const checkout=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  const inside=(a,b)=>{const r=relative(a,b);return r===''||r!=='..'&&!r.startsWith('../')&&!isAbsolute(r);};
  assert(!inside(root,checkout)&&!inside(checkout,root),'Restore root must be outside checkout');
  return root;
}
export function serialSourceRoot(){
  const root=serialRoot();
  assert(readdirSync(root).length===0,'Synthetic source directory must be empty');
  const source=join(root,'source');mkdirSync(source,{mode:0o700});
  return source;
}
