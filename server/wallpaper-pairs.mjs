import {validDate} from './store.mjs';

// Explicit private operator configuration. No inferred character names or grants.
export function wallpaperPairPolicy(raw='{}'){
  const invalid=()=>{throw Error('Invalid VELOUR_WALLPAPER_PAIRS');};
  let parsed;
  try{parsed=JSON.parse(raw);}catch{invalid();}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length>100)invalid();
  const pairs=new Map();
  for(const [key,value] of Object.entries(parsed)){
    const id=Number(key);
    if(!Number.isSafeInteger(id)||id<1||id>999999999999999||String(id)!==key||!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='after,before,style'||!['heart','broken'].includes(value.style)||value.before===value.after||![value.before,value.after].every(date=>date===null||validDate(date))||(value.before!==null&&value.after!==null&&value.before>=value.after))invalid();
    pairs.set(id,Object.freeze({...value}));
  }
  return id=>pairs.get(id)??null;
}

// Use the existing role-filtered appearance boundary; never grant a historical
// restricted image merely because it was selected in the operator configuration.
export async function withWallpaperPair(store,current,role,date,policy){
  if(!current)return current;
  const config=policy(current.id);
  if(!config)return current;
  const at=async selected=>selected===date?current:await store.phoneAppearance(current.id,role,selected);
  const before=await at(config.before),after=await at(config.after);
  if(!before?.wallpaper||!before.lockscreen||!after?.wallpaper||!after.lockscreen)return current;
  if(before.wallpaper.id===after.wallpaper.id&&before.lockscreen.id===after.lockscreen.id)return current;
  const pair=p=>({wallpaper:p.wallpaper,lockscreen:p.lockscreen});
  return {...current,wallpaperPair:{style:config.style,before:pair(before),after:pair(after)}};
}
