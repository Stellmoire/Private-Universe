// Explicit, version-local author markup. Never infer events, groups or portraits
// from ordinary prose. Photo IDs are references, not grants.
const marker=/^\[\[(photo|portrait):([1-9]\d{0,15})\]\]$/;
const group=/^## ([^\r\n]+)$/;
const event=/^(\d{4}-\d{2}-\d{2}) [—–] \S/;
const fields=['biography','family','relationships'];
export function editorialMedia(source){
  const references=[];
  for(const field of fields){
    const value=source[field]||'';
    for(const block of value.split(/\r?\n[ \t]*\r?\n+/)){
      const lines=block.split(/\r?\n/);
      for(const [index,line] of lines.entries()){
        const match=line.match(marker);
        if(!match)continue;
        const id=Number(match[2]),portrait=match[1]==='portrait';
        if(!Number.isSafeInteger(id)||portrait!==(field==='relationships')||
          (portrait?(index===0||lines[0].startsWith('## ')||!/^.+ [—–] .+$/u.test(lines[0])||lines.slice(1).filter(x=>marker.test(x)).length!==1):index!==0))return null;
        references.push({field,line,id});
        if(references.length>12)return null;
      }
    }
  }
  return references;
}
export function editorialStructure(source,field){
  const value=source[field]||'';
  const structure=value.split(/\r?\n[ \t]*\r?\n+/).map(block=>{
    const lines=block.split(/\r?\n/),first=lines[0],parts=[];
    if(group.test(first)&&lines.length===1)parts.push('heading');
    const dated=field!=='relationships'&&first.match(event);
    if(dated)parts.push('date:'+dated[1]);
    for(const line of lines)if(marker.test(line))parts.push(line);
    return parts;
  });
  return structure.some(x=>x.length)?structure:null;
}
export function redactEditorialMedia(source,visible){
  const copy={...source};
  for(const field of fields)if(copy[field]){
    const blocks=copy[field].split(/(\r?\n[ \t]*\r?\n+)/);
    let removed=false;const kept=[];
    for(let i=0;i<blocks.length;i+=2){
      const lines=blocks[i].split(/(\r?\n)/),first=lines[0].match(marker);
      if(first?.[1]==='photo'&&!visible.has(Number(first[2]))){removed=true;continue;}
      const text=[];
      for(let j=0;j<lines.length;j+=2){
        const m=lines[j].match(marker);
        if(m&&!visible.has(Number(m[2]))){removed=true;continue;}
        text.push(lines[j],lines[j+1]||'');
      }
      kept.push(text.join(''),blocks[i+1]||'');
    }
    if(removed){copy[field]=kept.join('').trim();if(!copy[field])delete copy[field];}
  }
  return copy;
}
