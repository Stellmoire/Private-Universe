import {validId} from './auth.mjs';

// Runtime-only grants: no real account IDs or phone content in this repository.
export function phoneGrantPolicy(raw='{}'){
  const parsed=JSON.parse(raw);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length>100)throw Error('Invalid coauthor grants');
  const grants=new Map();
  for(const [id,phones] of Object.entries(parsed)){
    if(!validId(id)||!Array.isArray(phones)||!phones.length||phones.length>50||
      phones.some(p=>!Number.isSafeInteger(p)||p<1||p>999999999999999)||new Set(phones).size!==phones.length)throw Error('Invalid coauthor grant');
    grants.set(id,Object.freeze([...phones]));
  }
  return id=>grants.get(id)??[];
}

// Explicit route allowlist. Do not treat arbitrary /phones/:id paths as scoped:
// each additional social/shared route has its own actor and read restrictions.
export function scopedRoute(path){
  const phone=path.match(/^\/api\/phones\/(\d{1,15})\/(?:appearance|gallery|albums|dossier|activity|chronicle|conversations(?:\/\d+(?:\/(?:preferences|viewed|messages(?:\/\d+(?:\/(?:edit|reaction))?)?))?)?|still(?:\/(?:profile|follow|posts|post)(?:\/\d+(?:\/(?:like|comment|delete))?)?)?|photo-ref\/\d+|trash(?:\/\d+\/(?:original|thumbnail))?|photo-batch|text-apps\/[a-z]+(?:\/\d+(?:\/status)?)?)$/);
  if(phone)return {phone:Number(phone[1])};
  const album=path.match(/^\/api\/albums\/(\d{1,15})(?:\/(?:settings|reorder|transfer|photos(?:\/\d+(?:\/(?:favorite|dates|original|thumbnail|screen|portrait|viewed))?)?))?$/);
  return album?{album:Number(album[1])}:null;
}
