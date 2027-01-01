// 여행다트 서비스 워커 — 한 번 열면 인터넷이 없어도 열리도록 앱 파일을 저장해 둔다.
// 파일을 바꾸면 VERSION 을 올려야 새 파일로 바뀐다.
const VERSION = 'travel-dart-1.1.1';
const CORE = [
  './',
  'index.html',
  'css/style.css',
  'js/geo.js',
  'js/mapview.js',
  'js/app.js',
  'assets/data/mapdata.js',
  'assets/data/places.js',
  'assets/fonts/jua-subset.woff2',
  'assets/fonts/pretendard-400-subset.woff2',
  'assets/fonts/pretendard-700-subset.woff2',
  'manifest.webmanifest',
  'icons/favicon.svg',
  'icons/icon-192.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('travel-dart-') && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 카카오맵·네이버 등 바깥 링크는 건드리지 않는다

  // 페이지: 인터넷 먼저, 안 되면 저장해 둔 것
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put('index.html', copy)); return res; })
        .catch(() => caches.match('index.html', { ignoreSearch: true }))
    );
    return;
  }
  // 나머지 파일: 저장해 둔 것 먼저
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }))
  );
});
