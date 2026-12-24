/* Public-only offline fallback. No movies, signed URLs, chat, auth, or API data in Cache Storage. */
const PREFIX="cinemachoopistha-public-";
const CACHE=PREFIX+"20261225-pwa1";
const SCOPE=self.registration.scope;
const OFFLINE=new URL("offline.html",SCOPE).href;
const PUBLIC_FILES=["offline.html","icons/icon-192.png","icons/icon-512.png","icons/apple-touch-icon.png"].map(file=>new URL(file,SCOPE).href);
const ALLOWED=new Set(PUBLIC_FILES);
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PUBLIC_FILES.map(url=>new Request(url,{cache:"reload"})))));
  // Do not skip waiting or reload active clients; updates must never break a call.
});
self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);await self.clients.claim();})());
});
self.addEventListener("fetch",event=>{
  const req=event.request;
  if(req.method!=="GET")return;
  const url=new URL(req.url);
  if(url.origin!==self.location.origin||!url.href.startsWith(SCOPE))return;
  if(req.mode==="navigate"){
    event.respondWith((async()=>{try{return await fetch(req,{cache:"no-store"});}catch(err){return (await caches.match(OFFLINE,{cacheName:CACHE}))||new Response("Cinema Choopistha is offline. Reconnect and try again.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});}})());
    return;
  }
  if(ALLOWED.has(url.href)){
    event.respondWith((async()=>{const cached=await caches.match(req,{cacheName:CACHE});return cached||fetch(req);})());
  }
  // Every other request uses ordinary network/browser handling, not Cache Storage.
});
