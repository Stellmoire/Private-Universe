// Process-local overload protection for public alpha, not identity or ACL.
// All keys originate from verified Telegram identities, never forwarded headers.
function bucket(burst,rate,clock){
  let tokens=burst,last=clock();
  return ()=>{
    const now=clock();
    tokens=Math.min(burst,tokens+Math.max(0,now-last)*rate/1000);last=now;
    if(tokens<1)return false;
    tokens-=1;return true;
  };
}
function budget({burst,rate,concurrent,clock}){
  const spend=bucket(burst,rate,clock);
  let active=0;
  return ()=>{
    if(active>=concurrent||!spend())return null;
    active++;
    let released=false;
    return ()=>{if(!released){released=true;active--;}};
  };
}
function identities({burst,rate,concurrent,clock,maxIdentities}){
  const entries=new Map();
  // Do not discard a live/depleted entry to admit a different user.
  const idleMs=Math.max(600000,Math.ceil(burst/rate*1000));
  return id=>{
    const now=clock();let entry=entries.get(id);
    if(!entry){
      if(entries.size>=maxIdentities){
        for(const [key,value] of entries)if(value.active===0&&now-value.last>=idleMs)entries.delete(key);
        if(entries.size>=maxIdentities)return null;
      }
      entry={spend:bucket(burst,rate,clock),active:0,last:now};
      entries.set(id,entry);
    }
    entry.last=now;
    if(entry.active>=concurrent||!entry.spend())return null;
    entry.active++;
    let released=false;
    return ()=>{if(!released){released=true;entry.active--;entry.last=clock();}};
  };
}
export function createPublicAdmission({clock=()=>performance.now(),maxIdentities=4096}={}){
  const api=budget({burst:600,rate:20,concurrent:48,clock});
  const login=budget({burst:120,rate:2,concurrent:12,clock});
  const user=identities({burst:240,rate:4,concurrent:12,clock,maxIdentities});
  const signedLogin=identities({burst:6,rate:1/30,concurrent:2,clock,maxIdentities});
  return Object.freeze({api,login,user,signedLogin});
}
