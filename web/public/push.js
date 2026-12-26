// Chargé par le service worker : affiche une alerte de prix, même si l'application est fermée.
self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data.json(); } catch { /* message illisible : texte par défaut */ }
  event.waitUntil(self.registration.showNotification(message.title || "Comparateur de prix", {
    body: message.body || "Une nouvelle alerte vous attend.", icon: "/icon-192.png", tag: message.url, data: { url: message.url || "/suivi" },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(event.notification.data.url, self.location.origin).href;
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url);
    await open.focus();
    return open.navigate(url);
  })());
});
