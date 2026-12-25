// This module never replaces the phone list or handles input.
if(document.body.hasAttribute('data-entry-art'))installEntryArt();

function installEntryArt(){
  const portrait=matchMedia('(orientation: portrait)');
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer=matchMedia('(hover: hover) and (pointer: fine)');
  const connection=navigator.connection;
  const layer=document.createElement('div');
  layer.className='entry-art';
  layer.setAttribute('aria-hidden','true');
  const poster=new Image();
  poster.alt='';
  poster.fetchPriority='high';
  poster.decoding='async';
  const video=document.createElement('video');
  video.preload='none';
  video.loop=true;
  video.muted=true;
  video.playsInline=true;
  video.disablePictureInPicture=true;
  video.tabIndex=-1;
  video.onplaying=()=>{video.hidden=false;};
  video.onerror=()=>{video.hidden=true;};
  let posterTimer,motionTimer,motionNotBefore=0;
  function resetMotionDelay(){
    clearTimeout(motionTimer);motionTimer=null;motionNotBefore=0;
  }
  function releaseMotion(){
    clearTimeout(posterTimer);
    posterTimer=null;
    sync();
  }
  poster.onload=()=>{poster.hidden=false;releaseMotion();};
  poster.onerror=()=>{poster.hidden=true;releaseMotion();};
  layer.append(poster,video);
  document.body.prepend(layer);

  function resetPan(){
    layer.style.removeProperty('--art-x');
    layer.style.removeProperty('--art-y');
  }
  function disableParallax(){
    layer.removeAttribute('data-parallax');
    resetPan();
  }
  function pan(event){
    if(!layer.hasAttribute('data-parallax')||event.pointerType!=='mouse')return;
    layer.style.setProperty('--art-x', (innerWidth/2-event.clientX)*.022+'px');
    layer.style.setProperty('--art-y', (innerHeight/2-event.clientY)*.022+'px');
  }
  window.addEventListener('pointermove',pan,{passive:true});
  document.documentElement.addEventListener('pointerleave',resetPan);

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
    if(active&&!loading&&!reduce.matches&&!connection?.saveData&&!document.hidden&&finePointer.matches)layer.setAttribute('data-parallax','');
    else disableParallax();
    if(!active){resetMotionDelay();return stop();}
    const base='/api/entry-art/ink'+(portrait.matches?'-mobile':'');
    if(layer.dataset.base!==base){
      layer.dataset.base=base;
      resetMotionDelay();
      stop();
      clearTimeout(posterTimer);
      poster.hidden=true;
      posterTimer=setTimeout(releaseMotion,1500);
      poster.src=base+'.webp';
    }
    if(loading||posterTimer!=null||reduce.matches||connection?.saveData){resetMotionDelay();return stop();}
    if(document.hidden){resetMotionDelay();return video.pause();}
    if(video.getAttribute('src')!==base+'.mp4'){
      // The still poster is already available. Do not spend network/decoder
      // capacity on decorative motion until the visible portraits settle.
      if(document.querySelector('#root img[data-appearance-state="pending"]')){resetMotionDelay();return;}
      const now=performance.now();
      if(!motionNotBefore)motionNotBefore=now+350;
      if(now<motionNotBefore){
        clearTimeout(motionTimer);
        motionTimer=setTimeout(sync,Math.ceil(motionNotBefore-now));
        return;
      }
      resetMotionDelay();
      video.hidden=true;
      video.src=base+'.mp4';
    }
    if(!video.paused)return;
    video.play().catch(()=>{if(video.paused)video.hidden=true;});
  }

  new MutationObserver(sync).observe(document.body,{attributeFilter:['data-screen']});
  for(const query of [portrait,reduce,finePointer])query.addEventListener('change',sync);
  connection?.addEventListener?.('change',sync);
  document.addEventListener('visibilitychange',sync);
  document.addEventListener('velour:appearance-settled',sync);
  window.addEventListener('pagehide',()=>{disableParallax();resetMotionDelay();video.pause();});
  window.addEventListener('pageshow',sync);
  sync();
}
