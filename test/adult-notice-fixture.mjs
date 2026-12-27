// Existing browser feature tests start after the adult notice. Only synthetic
// loopback fixture pages get this explicit test precondition.
export async function adultFixturePage(host,...args){
  const page=await host.newPage(...args);
  await page.addInitScript(()=>{
    if(location.hostname==='127.0.0.1')localStorage.setItem('velour.adult-notice.v1','accepted');
  });
  return page;
}
