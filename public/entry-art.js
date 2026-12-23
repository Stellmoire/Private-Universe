// This module never replaces the phone list or handles input.
if(document.body.hasAttribute('data-entry-art'))installEntryArt();

function installEntryArt(){
  const portrait=matchMedia('(orientation: portrait)');
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const connection=navigator.connection;
  const layer=document.createElement('div');
  layer.className='entry-art';
  layer.setAttribute('aria-hidden','true');
  const poster=new Image();
  poster.alt='';
  poster.fetchPriority='high';
  poster.decoding='async';
  const video=document.createElement('video');
  video.loop=true;
  video.muted=true;
  video.playsInline=true;
  video.disablePictureInPicture=true;
  video.tabIndex=-1;
  video.onplaying=()=>{video.hidden=false;};
  video.onerror=()=>{video.hidden=true;};
  let posterTimer;
  function releaseMotion(){
    clearTimeout(posterTimer);
    posterTimer=null;
    sync();
  }
  poster.onload=()=>{poster.hidden=false;releaseMotion();};
  poster.onerror=()=>{poster.hidden=true;releaseMotion();};
  layer.append(poster,video);
  document.body.prepend(layer);

  function stop(){
    video.pause();
    video.hidden=true;
    if(video.hasAttribute('src')){
      video.removeAttribute('src');
      video.load();
    }
  }

  function sync(){
    const loading=document.body.dataset.screen==='entry-loading';
    const active=loading||['phones','dossier'].includes(document.body.dataset.screen);
    layer.hidden=!active;
    if(!active)return stop();
    const base='/api/entry-art/ink'+(portrait.matches?'-mobile':'');
    if(layer.dataset.base!==base){
      layer.dataset.base=base;
      stop();
      clearTimeout(posterTimer);
      poster.hidden=true;
      posterTimer=setTimeout(releaseMotion,1500);
      poster.src=base+'.webp';
    }
    if(loading||posterTimer!=null||reduce.matches||connection?.saveData)return stop();
    if(document.hidden)return video.pause();
    if(video.getAttribute('src')!==base+'.mp4'){
      video.hidden=true;
      video.src=base+'.mp4';
    }
    if(!video.paused)return;
    video.play().catch(()=>{if(video.paused)video.hidden=true;});
  }

  new MutationObserver(sync).observe(document.body,{attributeFilter:['data-screen']});
  for(const query of [portrait,reduce])query.addEventListener('change',sync);
  connection?.addEventListener?.('change',sync);
  document.addEventListener('visibilitychange',sync);
  window.addEventListener('pagehide',()=>video.pause());
  window.addEventListener('pageshow',sync);
  sync();
}
