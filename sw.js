// Margeo service worker : coquille de l'application disponible hors-ligne.
// Les appels API (Render) et Supabase ne sont JAMAIS mis en cache ici : les données sont gérées par l'application.
const CACHE = "margeo-shell-v5";
const SHELL = ["./", "index.html", "margeo-edit.js", "theme-clair.css", "manifest.json", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Bibliothèque Supabase (CDN) : mise en cache pour que la connexion fonctionne hors-ligne.
  if (url.hostname === "cdn.jsdelivr.net") {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const cached = await c.match(req);
      const net = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => cached);
      return cached || net;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return; // API, Supabase, FedaPay : réseau direct

  // Pages et fichiers du site : réseau d'abord, cache en secours.
  // CORRECTION : seule une navigation retombe sur index.html ; un script ou une image manquants ne reçoivent plus du HTML.
  e.respondWith(
    fetch(req)
      .then((r) => { if (r.ok && r.type === "basic") { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; })
      .catch(() => caches.match(req).then((m) => m || (req.mode === "navigate" ? caches.match("index.html") : Response.error())))
  );
});
