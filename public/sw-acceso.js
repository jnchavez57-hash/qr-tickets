/* ============================================================
   SERVICE WORKER DEL ESCÁNER
   ------------------------------------------------------------
   Solo para que /acceso abra aunque alguien recargue la página
   sin señal. Guarda la página del escáner (red primero, copia si
   no hay red) y los archivos de /assets (copia primero:
   llevan huella en el nombre y nunca cambian). Todo lo demás
   pasa directo a la red, incluidas las rutas que deciden
   entradas: esas JAMÁS se responden de una copia.
   ============================================================ */

const CACHE = "escaner-v2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const guardada = await cache.match(req);
        if (guardada) return guardada;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (url.pathname === "/acceso" && req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copia = res.clone();
            caches.open(CACHE).then((cache) => cache.put("/acceso", copia));
          }
          return res;
        })
        .catch(() => caches.match("/acceso").then((r) => r || Response.error())),
    );
  }
});
