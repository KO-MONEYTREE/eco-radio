/* 홈 화면에 설치할 수 있게 하고, 인터넷이 안 될 때는 마지막으로 받은 화면과 목록을 보여 준다.
   늘 새것을 먼저 받아 오고, 받지 못했을 때만 저장해 둔 것을 쓴다. 저장되는 목록은 잠긴 그대로다.
   소리 파일(audio/)은 화면(app.js)이 따로 저장해 두므로 여기서는 건드리지 않는다. */
var BOX = 'eco-radio-v1';
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) { return n !== BOX && n !== 'eco-radio-audio'; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.indexOf('/audio/') >= 0) return;
  e.respondWith(fetch(req).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      e.waitUntil(caches.open(BOX).then(function (box) { return box.put(req, copy); }));
    }
    return res;
  }).catch(function () {
    return caches.match(req, { ignoreSearch: true }).then(function (hit) { return hit || Response.error(); });
  }));
});
