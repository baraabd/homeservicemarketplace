/* global self */
// No API responses, credentials or message contents are placed in storage.
self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  if (
    typeof payload?.path !== 'string' ||
    typeof payload.title !== 'string' ||
    typeof payload.body !== 'string'
  )
    return;
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      data: { path: payload.path },
      tag: payload.path,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.path;
  if (typeof path !== 'string') return;
  // A fixed same-origin destination. The router validates the payload with
  // the same allowlist as native taps before running normal auth guards.
  event.waitUntil(self.clients.openWindow('/open?path=' + encodeURIComponent(path)));
});
