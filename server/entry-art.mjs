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

export function loadEntryArt(directory=new URL('../private/entry/',import.meta.url)){
  const assets=new Map();
  try{
    for(const [name,digest] of Object.entries(digests)){
      const file=new URL(name,directory);
      const stat=statSync(file);
      if(!stat.isFile()||stat.size>4*1024*1024)return null;
      const bytes=readFileSync(file);
      if(createHash('sha256').update(bytes).digest('hex')!==digest)return null;
      assets.set('/api/entry-art/'+name,{bytes,mime:name.endsWith('.mp4')?'video/mp4':'image/webp'});
    }
  }catch{
    // Absent or incomplete bundle must not prevent the archive from starting.
    return null;
  }
  return assets;
}
