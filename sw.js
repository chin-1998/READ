/* Research Hub PWA Service Worker (v6.7.1)
 * Lưu bộ nhớ đệm vỏ ứng dụng để mở tức thì; luôn bỏ qua cache với Google API & Crossref.
 * v6.7.1: nạp tệp cùng nguồn với cache: 'no-cache' kết hợp ?v=6.7.1 chống ghép lệch phiên bản trên GitHub Pages.
 */
// Mọi cache của Research Hub đều mang tiền tố này. Các app khác cùng origin (vd. <tên>.github.io)
// có cache riêng — Research Hub không được đụng vào.
const CACHE_PREFIX = 'research-hub-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v6.7.1';
const SHELL_VER = '6.7.1';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './css/fonts.css?v=' + SHELL_VER,
  './css/style.css?v=' + SHELL_VER,
  './js/utils.js?v=' + SHELL_VER,
  './js/storage.js?v=' + SHELL_VER,
  './js/note-editor.js?v=' + SHELL_VER,
  './js/library-ui.js?v=' + SHELL_VER,
  './js/matrix.js?v=' + SHELL_VER,
  './js/pdf-reader.js?v=' + SHELL_VER,
  './js/app.js?v=' + SHELL_VER,
  './js/app-matrix.js?v=' + SHELL_VER,
  './js/app-batch.js?v=' + SHELL_VER,
  './js/app-reader.js?v=' + SHELL_VER
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(
        SHELL_ASSETS.map((url) =>
          fetch(new Request(url, { cache: 'no-cache' })).then((res) => {
            if (!res || !res.ok) throw new Error('SW install fetch failed: ' + url);
            return cache.put(url, res);
          })
        )
      ))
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

  // PDF.js được khóa SHA-256 nên cho phép tái sử dụng bộ nhớ đệm chuẩn; các tệp vỏ dùng no-cache để luôn lấy bản mới nhất khi có mạng
  const isImmutableVendor = /\/pdf(?:\.worker)?\.min\.js$/i.test(url.pathname);
  const netFetch = isImmutableVendor ? fetch(req) : fetch(req, { cache: 'no-cache' });

  event.respondWith(
    netFetch
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
