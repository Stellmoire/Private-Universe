import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';

// Optional read-only deployment bundle. Only these exact, decorative assets
// can be served. No URL segments or account data enter a filesystem path.
const digests = {
  'ink-mobile.mp4': '570844ed1907322316bdd4d1a8a56b24192ebb145d6ad30ba26bdbab6104d81c',
  'ink-mobile.webp': '8fb45ef2622b8a6cbc9d863249080b7a7953514ac201ef1e18007f8bd54cb1cf',
  'ink.mp4': 'eeab358cd815249ea137b4dd5f273bd7465e1d3d28360e3d60f728ae4fdf6922',
  'ink.webp': '4cd1032a94503c507b706c0e8245520a6085ba424a3bbed33e1d5c7e116de918',
};

const mistDigests = {
  'ink-mobile.mp4': '61c1a9a2a6b0067173ae162e1b733b4d541d46de431070facf87d0aa10284b45',
  'ink-mobile.webp': '3efe3d05f7f0f4b8b6ca45b6566f0a20042031e56e43e9d9ddf01f1f301644cd',
  'ink.mp4': 'c9ec9f290c5f76ced39aa72b28c7967dcc94d906d88b7ce735142a3eafd45ea6',
  'ink.webp': '6e5a0d8b9b4920ddefcd8ad592c4e3d52ec451636ce9d44d9baaada5def1bd9e',
};

export function loadEntryArt(directory=new URL('../private/entry/',import.meta.url)){
  const assets=new Map();
  let pack;
  try{
    for(const [name,digest] of Object.entries(digests)){
      const file=new URL(name,directory);
      const stat=statSync(file);
      if(!stat.isFile()||stat.size>4*1024*1024)return null;
      const bytes=readFileSync(file);
      const actual=createHash('sha256').update(bytes).digest('hex');
      // Accept either complete release, never mixed posters and loops.
      pack??=actual===digest?digests:mistDigests;
      if(actual!==pack[name])return null;
      assets.set('/api/entry-art/'+name,{bytes,mime:name.endsWith('.mp4')?'video/mp4':'image/webp'});
    }
  }catch{
    // Absent or incomplete bundle must not prevent the archive from starting.
    return null;
  }
  return assets;
}
