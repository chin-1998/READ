/* Research Hub PWA Service Worker (v6.7)
 * Lưu bộ nhớ đệm vỏ ứng dụng để mở tức thì; luôn bỏ qua cache với Google API & Crossref.
 */
// Mọi cache của Research Hub đều mang tiền tố này. Các app khác cùng origin (vd. <tên>.github.io)
// có cache riêng — Research Hub không được đụng vào.
const CACHE_PREFIX = 'research-hub-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v6.7';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './css/fonts.css',
  './css/style.css',
  './js/utils.js',
  './js/storage.js',
  './js/note-editor.js',
  './js/library-ui.js',
  './js/matrix.js',
  './js/pdf-reader.js',
  './js/app.js',
  './js/app-matrix.js',
  './js/app-batch.js',
  './js/app-reader.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      // Chỉ xóa bản cũ của chính Research Hub; giữ nguyên cache của app khác trên cùng origin
      Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Tuyệt đối không chặn hoặc lưu cache các yêu cầu API bên ngoài (Google OAuth, Google Drive, Crossref, Open Library)
  if (url.origin !== self.location.origin) return;

  // Network-first cho cùng nguồn: luôn ưu tiên bản mới nhất khi có mạng, mất mạng thì dùng bản cache
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
  );
});
