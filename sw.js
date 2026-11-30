const SHELL_CACHE = "motonav-shell-v1";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.allSettled(
        SHELL_ASSETS.map((url) =>
          fetch(url, { credentials: "include", cache: "reload" })
            .then((res) => {
              if (res && res.ok) return cache.put(url, res);
            })
            .catch(() => {})
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isNav = req.mode === "navigate" || url.pathname === "/" || url.pathname === "/index.html";
  if (isNav) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copyIndex = res.clone();
            const copyRoot = res.clone();
            caches.open(SHELL_CACHE).then((c) => Promise.all([
              c.put("/index.html", copyIndex),
              c.put("/", copyRoot)
            ])).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match("/index.html")
            .then((r) => r || caches.match("/"))
            .then((r) => r || new Response("MotoNav offline cache empty — open once while online.", { status: 503 }))
        )
    );
    return;
  }

  // Same-origin static assets (manifest, icons): network-first with cache fallback
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
