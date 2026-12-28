// Explicit image assignments, independent of story dates. No inferred grants.
const validId=id=>Number.isSafeInteger(id)&&id>0&&id<=999999999999999;
const keys=(value,expected)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===expected;
export function normalizeWallpaperSelection(value){
  if(value===null)return null;
  if(!keys(value,'after,before,style')||!['heart','broken'].includes(value.style)||
     !['before','after'].every(mode=>keys(value[mode],'lockscreen,wallpaper')&&
       ['lockscreen','wallpaper'].every(kind=>validId(value[mode][kind])))||
     ['lockscreen','wallpaper'].every(kind=>value.before[kind]===value.after[kind]))throw new TypeError('Invalid wallpaper selection');
  return {style:value.style,before:{lockscreen:value.before.lockscreen,wallpaper:value.before.wallpaper},
    after:{lockscreen:value.after.lockscreen,wallpaper:value.after.wallpaper}};
}
export async function resolveWallpaperSelection(value,lookup){
  if(value===null)return null;
  const selection=normalizeWallpaperSelection(value),pair={style:selection.style};
  for(const mode of ['before','after']){
    pair[mode]={};
    for(const kind of ['lockscreen','wallpaper']){
      const ref=await lookup(selection[mode][kind]);
      if(!ref||ref.id!==selection[mode][kind]||!Number.isSafeInteger(ref.album_id))return null;
      pair[mode][kind]=ref;
    }
  }
  return pair;
}
