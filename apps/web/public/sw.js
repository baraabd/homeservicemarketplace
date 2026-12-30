/* global self, importScripts */
// Network-only document recovery. No CacheStorage, API interception, stored
// responses or write replay. Cold launches in a native shell use bundled HTML.
importScripts('/push-worker.js');
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.mode !== 'navigate' ||
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/v1/')
  )
    return;
  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(
          `<!doctype html>
<html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>بأمرك | Offline</title>
<style>body{margin:0;display:grid;min-height:100svh;place-items:center;background:#f2f6fb;color:#172541;font:1rem/1.7 system-ui;text-align:center}
main{padding:max(24px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(24px,env(safe-area-inset-left));max-width:26rem}
a{display:inline-block;background:#17479e;color:white;border-radius:1rem;padding:.8rem 2rem;text-decoration:none;font-weight:bold}h1{font-size:1.55rem}</style>
<main><h1>تعذّر الاتصال بالإنترنت</h1><p>تحقّق من الشبكة ثم أعد المحاولة لفتح الصفحة.</p>
<p lang="en" dir="ltr">You’re offline. Check your connection and try again.</p>
<a href="">إعادة المحاولة / Retry</a></main></html>`,
          {
            status: 503,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy':
                "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
            },
          },
        ),
    ),
  );
});
