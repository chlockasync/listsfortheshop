/* Generated release inventory: regenerate with python tools/build_release.py VERSION. */
// BEGIN RELEASE INVENTORY
const RELEASE="0.1.135";
const ASSETS={
  "index.html": "sha256-u2r1gXjPXSfh/MJC7Oybq+kILazbNntBddYCosFxpxQ=",
  "manifest.webmanifest": "sha256-gEeRj2MZWByK2HRMQlvALWV3oy+ixDxm72nmzc8oEBg=",
  "icon-192.png": "sha256-w/4sXBfMn6HmExRJQ4jhCjfXCPukXJKvJwbGfEjp8sw=",
  "icon-512.png": "sha256-Qf/Vx8mrqg1YFEV0eKC5mDWznCxGWqfaGpItnXNO6Os=",
  "activity-math.js?v=0.1.135": "sha256-KfIxIta93dvRZmsIwifa+33Y36dEUmUgYEXZ8THKofo=",
  "calorie-budget.js?v=0.1.135": "sha256-Or/m0N+kxF0y2ei6eu2BKwYd50jNcUwOvXpb70mt+SE=",
  "piechart-shared.js?v=0.1.135": "sha256-etCARFMpZqPCkJLZ1LE0Z24eOahLhgYfAGprz+apf/Q=",
  "piechart-entry-flows.js?v=0.1.135": "sha256-Kk4YZSmFnhIlIFkCp9uUk/AnNcGfuFx9TQ4glBv4pBw=",
  "piechart-fdm-flows.js?v=0.1.135": "sha256-5lZyaOZUJ0jfI51/TfaIFOSV7KnoPYxHh7Cghy4yA9Y=",
  "piechart-chart-data.js?v=0.1.135": "sha256-NccBzEocoOLVwtTDtI/KEz4j3CLHVX8ZiweZSSerFyM=",
  "piechart-updates.js?v=0.1.135": "sha256-4dSBnBHclbzuYk2U3zYU7dxIL6L2gWJu5MWRUupd3Rk=",
  "piechart-db.js?v=0.1.135": "sha256-AtTFsze9w4yMNOZhyJ1Hek1IXZSCNridAYr7wWz7FMw=",
  "firebase-config.js?v=0.1.135": "sha256-IsXhHLMkdYUYl8cPOQZX+kfsTorx00s1I18d0H7QQP0=",
  "piechart-db-sync.mjs?v=0.1.135": "sha256-3Og+R/2mDyAvmPP8MRIzjawAQ6Ga4h8orfRrrfxkc8I=",
  "piechart-local-store.mjs?v=0.1.135": "sha256-xQ6he8s5DcuyS2l5+BkJSq3ulfgMsf5qVxZ7ldln5Fk=",
  "nz-concise-2021.js?v=0.1.135": "sha256-DJ3mKUyWvbO2bI/Vh+IVFM1/wK1e/atQRwDfNKVLnGE=",
  "au-afcd-r3.js?v=0.1.135": "sha256-wTvflDTMWEGggZuwKbQ4lMG2LTzIZzgrTNiKd151IyY=",
  "usda-foundation-2026.js?v=0.1.135": "sha256-HXU3C/ZNIMTIXKRu6sQNGP/mjkI7UGBNXjlXcDNW9FU=",
  "nz-foodfiles-2024-fibre.js?v=0.1.135": "sha256-sY/28cUdagc8VPiaqgy9vyUwko/EPGmR2zQX1bM0Xmk=",
  "afcd-food-groups-r3.js?v=0.1.135": "sha256-qxH0d5DSBEoDIfQxK1fbvZEKnF+wtrv7pL57HUp36Dg=",
  "fibre-groups.js?v=0.1.135": "sha256-RKygLVbj0nGT9meN43lmbIwYGvRAqzH8WjPokgqQFIg="
};
// END RELEASE INVENTORY
const scope=self.registration.scope;
const prefix='piechart-shell:'+scope+':';
const cacheName=prefix+RELEASE;
const absolute=path=>new URL(path,scope).href;
const assets=new Map(Object.entries(ASSETS).map(([path,integrity])=>[absolute(path),integrity]));
const index=absolute('index.html');
const completeKey=absolute('__piechart_release_complete__');
const inventory=JSON.stringify(ASSETS);
function compareVersions(a,b){
  const left=a.split('.').map(Number),right=b.split('.').map(Number);
  for(let i=0;i<3;i++)if(left[i]!==right[i])return left[i]-right[i];
  return 0;
}
function isAppWindow(client){
  const url=new URL(client.url);
  return url.origin===new URL(scope).origin&&(url.pathname===new URL(scope).pathname||url.pathname===new URL(index).pathname);
}
async function fetchVerified(url,integrity){
  const response=await fetch(url,{cache:'no-store',integrity,credentials:'same-origin',redirect:'error'});
  if(!response.ok)throw new Error('Release resource unavailable: '+url);
  return response;
}
async function stage(){
  // Never expose a partially downloaded release. The install event must succeed
  // before the browser makes this worker eligible for activation.
  // A stale CDN response must not replace a newer, fully staged release.
  for(const key of await caches.keys()){
    if(!key.startsWith(prefix))continue;
    const version=key.slice(prefix.length);
    if(!/^\d+\.\d+\.\d+$/.test(version))continue;
    const complete=await (await caches.open(key)).match(completeKey);
    if(complete&&compareVersions(version,RELEASE)>0)throw new Error('Older release refused');
  }
  const cache=await caches.open(cacheName);
  const complete=await cache.match(completeKey);
  if(complete){
    // Never overwrite a previously completed release under the same version.
    if(await complete.text()!==inventory)throw new Error('Release version reused');
    for(const url of assets.keys())if(!await cache.match(url))throw new Error('Previously staged release is incomplete');
    return;
  }
  try{
    for(const [url,integrity] of assets){
      const response=await fetchVerified(url,integrity);
      await cache.put(url,response);
    }
    await cache.put(completeKey,new Response(inventory));
  }catch(error){await caches.delete(cacheName);throw error;}
}
self.addEventListener('install',event=>event.waitUntil(stage()));
self.addEventListener('message',event=>{
  if(!['PIECHART_ACTIVATE_WHEN_HIDDEN','PIECHART_ACTIVATE_NOW'].includes(event.data?.type)||!event.source?.id)return;
  event.waitUntil((async()=>{
    const windows=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(isAppWindow);
    // Other documents may have unsaved operations. Without their consent, wait
    // for normal browser activation instead. No client is ever navigated.
    if(windows.length===1&&windows[0].id===event.source.id&&(event.data.type==='PIECHART_ACTIVATE_NOW'||windows[0].visibilityState==='hidden'))await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  // Keep older release assets while a suspended document may still request them.
  // Cold activation can remove old shells; never touch Firebase/browser storage.
  const windows=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(isAppWindow);
  if(!windows.length){for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key);}
  // No clients.claim() or worker-driven navigation; only an explicit Settings request can reload the page.
})()));
async function currentAsset(url){
  const cache=await caches.open(cacheName);
  return (await cache.match(url))||fetchVerified(url,assets.get(url));
}
async function versionedAsset(request){
  // A running older document retains its exact release URLs, even if a newer
  // worker has activated. Never serve newer bytes under an old release URL.
  for(const key of await caches.keys()){
    if(!key.startsWith(prefix)||key===cacheName)continue;
    const found=await (await caches.open(key)).match(request);
    if(found)return found;
  }
  return new Response('Release asset unavailable',{status:503});
}
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==new URL(scope).origin)return;
  if(request.mode==='navigate'&&isAppWindow({url:url.href})){
    event.respondWith(currentAsset(index));return;
  }
  if(assets.has(url.href)){event.respondWith(currentAsset(url.href));return;}
  // Only explicit release-versioned static JS paths are eligible for old shells.
  if(url.pathname.startsWith(new URL(scope).pathname)&&/\.(?:js|mjs)$/.test(url.pathname)&&/^\?v=\d+\.\d+\.\d+$/.test(url.search)){
    event.respondWith(versionedAsset(request));
  }
});
