// Configuration is private runtime metadata, never story content in source.
export function phoneGalleryOrder(raw='[]'){
  let ids;
  try{ids=JSON.parse(raw);}catch{throw Error('Invalid VELOUR_CANONICAL_PHONE_ORDER');}
  if(!Array.isArray(ids)||ids.length>10000||ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length)
    throw Error('Invalid VELOUR_CANONICAL_PHONE_ORDER');
  const rank=new Map(ids.map((id,index)=>[id,index]));
  // Only rank phones already returned by the authorized repository.
  // Stable sort preserves repository order for unlisted or newly created phones.
  return items=>rank.size?[...items].sort((a,b)=>(rank.get(a.id)??ids.length)-(rank.get(b.id)??ids.length)):items;
}
