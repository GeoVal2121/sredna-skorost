// Keeps the app and the visited map on the phone. Speed limits, cameras, forecasts and version.json are never stored here.
const shell = "shell", tiles = "map", maxTiles = 600, home = new URL("./", self.location).href;
const mapHosts = ["https://tiles.openfreemap.org/", "https://s3.amazonaws.com/elevation-tiles-prod/"];
let puts = 0;
// Every script named in the page carries its version or content hash, so a stored copy can never be outdated.
async function saveShell(response) {
  const cache = await caches.open(shell), html = await response.clone().text();
  const wanted = Array.from(html.matchAll(/(?:src|href)="([^":]+\?v=[^"]+)"/g), m => new URL(m[1], home).href);
  await Promise.all(wanted.map(async url => { if (!await cache.match(url)) await cache.add(url); }));
  await cache.put(home, response);
  for (const request of await cache.keys())
    if (request.url !== home && !wanted.includes(request.url)) await cache.delete(request);
}
// The newest page when the network is quick; the stored one when it is slow or missing.
async function page(event) {
  const network = fetch(event.request);
  event.waitUntil(network.then(r => r.ok && !r.redirected ? saveShell(r.clone()) : null).catch(() => { }));
  const stored = await caches.match(home, { cacheName: shell });
  if (!stored) return network;
  const fresh = network.then(r => r.ok ? r : stored, () => stored);
  // ?v= is the app reloading itself for a new release: wait for it.
  if (/[?&]v=/.test(event.request.url)) return fresh;
  return Promise.race([fresh, new Promise(resolve => setTimeout(resolve, 1500, stored))]);
}
async function store(request, response) {
  if (response.status !== 200) return;
  const cache = await caches.open(tiles);
  await cache.put(request, response);
  if (++puts % 50) return;
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - maxTiles)).map(key => cache.delete(key)));
}
async function mapFile(event) {
  const request = event.request, stored = await caches.match(request, { cacheName: tiles });
  // The style and the tile index change now and then: use the stored copy, refresh it for the next start.
  const changes = /\/(styles\/[a-z]+|planet)$/.test(request.url);
  if (stored && !changes) return stored;
  const network = fetch(request).then(response => {
    event.waitUntil(store(request, response.clone()).catch(() => { }));
    return response;
  });
  if (!stored) return network;
  event.waitUntil(network.catch(() => { }));
  return stored;
}
self.addEventListener("install", event => {
  self.skipWaiting();
  event.waitUntil(fetch(home).then(saveShell));
});
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const request = event.request, url = request.url;
  if (request.method !== "GET") return;
  if (request.mode === "navigate") { if (url.split(/[?#]/)[0] === home) event.respondWith(page(event)); }
  else if (mapHosts.some(host => url.startsWith(host))) event.respondWith(mapFile(event));
  else if (url.startsWith(home) && /\.(js|css)\?v=/.test(url))
    event.respondWith(caches.match(request, { cacheName: shell }).then(stored => stored || fetch(request)));
});
