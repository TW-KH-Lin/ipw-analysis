// Retire this legacy registration only. Leave active apps and open workbooks alone.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter(name => name.startsWith("ipw-workspace-v")).map(name => caches.delete(name)));
  await self.registration.unregister();
})()));
