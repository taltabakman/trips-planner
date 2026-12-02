// Service worker: makes the planner installable and lets it open offline with the last data it had.
// Pages: network first, cached copy when offline. Own files: cached, refreshed in the background.
// Libraries and fonts from CDNs: cached. Supabase, Open-Meteo and the AI are never cached.
const VERSION = "gazezet-v1";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "basemap.json", "basemap_slopes.json"];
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
