/* Push handlers, loaded into the Workbox service worker via importScripts. */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "Vrindavan Property Hub", body: event.data && event.data.text() };
  }
  const title = data.title || "Vrindavan Property Hub";
  const options = {
    body: data.body || "",
    icon: "/pwa-192x192.png",
    badge: "/pwa-192x192.png",
    tag: data.tag,
    renotify: !!data.tag,
    vibrate: [200, 100, 200],
    data: { link: data.link || "/", call: data.call || null },
    actions: data.call
      ? [
          { action: "call", title: "Call now" },
          { action: "open", title: "Open" },
        ]
      : [],
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const url =
    event.action === "call" && d.call
      ? "tel:" + String(d.call).replace(/[^0-9+]/g, "")
      : new URL(d.link || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      if (url.startsWith("tel:")) return self.clients.openWindow(url);
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin) {
          await w.focus();
          if ("navigate" in w) return w.navigate(url);
          return;
        }
      }
      return self.clients.openWindow(url);
    })()
  );
});
