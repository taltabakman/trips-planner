// Service worker: makes the planner installable and lets it open offline with the last data it had.
// Pages: network first, cached copy when offline. Own files: cached, refreshed in the background.
// Libraries and fonts from CDNs: cached. Supabase, Open-Meteo and the AI are never cached.
const VERSION = "gazezet-v32";
const SHELL = ["./", "index.html", "blend.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "favicon.ico", "favicon.svg", "basemap.json", "basemap_slopes.json", "ski_routes.json", "lion-bg.jpg"];
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
const put = (req, res) => { if (res && (res.ok || res.type === "opaque")) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); } return res; };

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.includes("/_test")) return; // local test pages
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((res) => put("index.html", res)).catch(() => caches.match("index.html")));
    return;
  }
  if (url.origin === location.origin) {
    e.respondWith(caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => put(req, res)).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (CDN.test(req.url)) e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => put(req, res))));
});

// Lock-screen notifications sent by the push Edge Function.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Gazezet", {
    body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag,
    icon: "icons/icon-192.png", data: { url: d.url || "./" },
  }));
});
// Tapping a notification focuses the app (or opens it) on the right panel.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope);
  const open = url.searchParams.get("open");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const c = list.find((w) => w.url.startsWith(self.registration.scope));
    if (c) { if (open) c.postMessage({ open }); return c.focus(); }
    return self.clients.openWindow(url.href);
  }));
});
