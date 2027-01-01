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
  // "Call now" opens the lead with ?call=1 so the app times the call and asks
  // for the outcome afterwards. Without a lead link, fall back to the dialer.
  let url;
  if (event.action === "call" && d.call) {
    const link = d.link && d.link.startsWith("/leads/") ? d.link : null;
    url = link
      ? new URL(link + (link.includes("?") ? "&" : "?") + "call=1", self.location.origin).href
      : "tel:" + String(d.call).replace(/[^0-9+]/g, "");
  } else {
    url = new URL(d.link || "/", self.location.origin).href;
  }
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
