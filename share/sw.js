// The service worker: keeps a copy of the site's own files so it opens without internet (offline mode).
// Network first: online, every file comes fresh (and the copy is updated); offline, the copy answers.
// The backend (another origin) is never touched here: js/api.js keeps the last answers itself.
const CACHE = "roundshare-files-v1";
const CORE = [
  "./", "index.html", "config.js", "css/share.css",
  "js/app.js", "js/api.js", "js/dom.js", "js/text.js", "js/editor.js", "js/packets.js", "js/offline.js", "js/offlinestore.js",
  "js/importer.js", "js/exportdlg.js", "js/settings.js", "js/search.js", "js/leaderboard.js", "js/people.js", "js/images.js",
  "js/markdown.js", "js/tutorial.js", "js/demo.js", "js/admin.js", "js/voice.js", "js/reader.js", "js/gen.js", "js/discord.js",
  "vendor/katex/katex.min.css", "vendor/katex/katex.min.js", "vendor/katex/mhchem.min.js", "vendor/Sortable.min.js", "vendor/marked.min.js",
  "vendor/fontawesome/css/fontawesome.min.css", "vendor/fontawesome/css/solid.min.css", "vendor/fontawesome/css/regular.min.css", "vendor/fontawesome/css/brands.min.css", "vendor/fontawesome/webfonts/fa-brands-400.woff2",
  "vendor/fontawesome/webfonts/fa-solid-900.woff2", "vendor/fontawesome/webfonts/fa-regular-400.woff2",
  "fonts/bricolage.woff2", "fonts/jetbrains.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
      return res;
    } catch {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === "navigate") return (await caches.match("index.html")) || Response.error();
      return Response.error();
    }
  })());
});
