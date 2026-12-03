const CACHE_NAME = 'saydaliti-pos-v30';
const  ASSETS = [
  './' ,
  './index.html' ,
  './data.js' ,
  './app1.js' ,
  './app2.js' ,
  './scanner.js' ,
  './manifest.json' ,
  './icon-192.png' ,
  './icon-512.png''./icon-512.png'
];;

self.addEventListener('install', event => {.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)));event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)));
  self.skipWaiting();self.skipWaiting();
}););

self.addEventListener('activate', event => {.addEventListener('activate', event => {
  event.waitUntil(event.waitUntil(
    caches.keys().then(keys =>caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    ))
  ););
  self.clients.claim();self.clients.claim();
}););

self.addEventListener('fetch', event => {.addEventListener('fetch', event => {
  إذا لم يكن نوع طلب الحدث هو GET أو كان عنوان URL الخاص به يتضمن 'script.google.com'، فسيتم إنهاء العملية.if (event.request.method !== 'GET' || event.request.url.includes('script.google.com')) return;
  event.respondWith(event.respondWith(
    fetch(event.request)fetch(event.request)
      .then(res => {then(res => {
        إذا (res && res.status === 200 && event.request.url.startsWith(self.location.origin)) {if (res && res.status === 200 && event.request.url.startsWith(self.location.origin)) {
          const clone = res.clone();const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }}
        إرجاع النتيجة؛return res;
      })})
      .catch(() => caches.match(event.request))catch(() => caches.match(event.request))
  ););
}););
