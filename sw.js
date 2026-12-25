/* White Shire Quick Finder PWA: app shell only. Live recommendations never cached as fresh. */
const VERSION='white-shire-quickfinder-shell-20261225-v86-all-walk-dedupe';
const SHELL=['/','/index.html','/styles.css','/app.js','/pwa.js','/video.js','/manifest.webmanifest',
 '/assets/icon.svg','/assets/icon-192.png','/assets/icon-512.png',
 '/assets/apple-touch-icon.png','/assets/the-white-shire-official-logo.jpg',
 '/assets/yorkshire-rose-line-art.svg','/assets/yorkshire-rose-heraldic.svg'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('white-shire-quickfinder-shell-')&&k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const req=event.request;
  if(req.method!=='GET')return;
  const url=new URL(req.url);
  if(url.origin!==self.location.origin)return;
  if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/data/'))return;
  if(req.mode==='navigate'){
    event.respondWith(fetch(req).then(r=>r.ok?r:caches.match('/index.html')).catch(()=>caches.match('/index.html')));
    return;
  }
  if(SHELL.includes(url.pathname)){
    // v83: shell assets serve from cache at once and refresh behind the
    // visit, instead of waiting on the network on every repeat visit.
    event.respondWith(caches.match(req).then(cached=>{
      const network=fetch(req).then(resp=>{if(resp.ok){const copy=resp.clone();event.waitUntil(caches.open(VERSION).then(cache=>cache.put(req,copy)));}return resp;});
      return cached||network.catch(()=>caches.match(req));
    }));
  }
});
