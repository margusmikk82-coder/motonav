const SHELL_CACHE = "motonav-shell-v3";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/js/ee-pois.js",
  "/js/mvt-decoder.js",
  "/js/cache-db.js",
  "/mvt-worker.js",
  "/privacy.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      let coreCached = false;
      await Promise.allSettled(
        SHELL_ASSETS.map((url) =>
          fetch(url, { credentials: "include", cache: "reload" })
            .then((res) => {
              if (res && res.ok) {
                if (url === "/" || url === "/index.html") coreCached = true;
                return cache.put(url, res);
              }
            })
            .catch(() => {})
        )
      );
      if (!coreCached) {
        throw new Error("Core app shell could not be cached");
      }
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith("motonav-shell-") && k !== SHELL_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isAppShell = url.pathname === "/" || url.pathname === "/index.html";
  const isOtherNav = req.mode === "navigate" && !isAppShell;

  if (isAppShell) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copyIndex = res.clone();
            const copyRoot = res.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then((c) => Promise.all([
                c.put("/index.html", copyIndex),
                c.put("/", copyRoot)
              ])).catch(() => {})
            );
            return res;
          }
          if (res && res.status >= 500) {
            return caches.match("/index.html").then((cached) => cached || caches.match("/") || res);
          }
          return res;
        })
        .catch(() =>
          caches.match("/index.html")
            .then((r) => r || caches.match("/"))
            .then((r) => r || new Response("MotoNav offline cache empty — open once while online.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" }
            }))
        )
    );
    return;
  }

  if (isOtherNav) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then((c) => c.put(url.pathname, copy)).catch(() => {})
            );
            return res;
          }
          if (res && res.status >= 500) {
            return caches.match(url.pathname).then((cached) => cached || res);
          }
          return res;
        })
        .catch(() =>
          caches.match(url.pathname)
            .then((r) => r || caches.match(req))
            .then((r) => r || new Response("Page unavailable offline.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" }
            }))
        )
    );
    return;
  }

  // Same-origin static assets (manifest, icons): network-first with safe cache fallback
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          event.waitUntil(
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {})
          );
          return res;
        }
        if (res && res.status >= 500) {
          return caches.match(req).then((cached) => cached || res);
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((r) => r || new Response("", { status: 504, statusText: "Offline" }))
      )
  );
});
