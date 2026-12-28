// App-shell cache for offline launch, plus Web Push. HTML and other files are network-first, hashed bundle files cache-first; /api and /ws are never cached (live data only).
const CACHE = "anvil-shell-v2";

// Android vibration per notification kind (ms on/off). Approvals and failures are longer so they read differently in a pocket.
const BUZZ = { done: [80, 60, 80], meeting: [80, 60, 80], calendar: [120, 80, 120], ask: [200, 100, 200, 100, 200], failed: [300, 120, 300] };

self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data ? e.data.json() : {};
  } catch {}
  const open = m.open || {};
  const hash = new URLSearchParams(Object.entries(open).filter(([, v]) => typeof v === "string")).toString();
  e.waitUntil(
    self.registration.showNotification(m.title || "Anvil", {
      body: m.body || "",
      tag: m.tag || undefined,
      renotify: Boolean(m.tag),
      icon: "/icons/icon-192.png",
      vibrate: BUZZ[m.kind] || BUZZ.done,
      requireInteraction: m.kind === "ask",
      actions: open.meet ? [{ action: "calendar", title: "Calendar" }] : [],
      data: { url: hash ? `/#${hash}` : "/", open },
    }),
  );
});

// Focus an open Anvil tab and hand it the target; otherwise open a new window on the deep link. A calendar reminder with a
// Meet link opens the call on tap; its "Calendar" button opens the agenda instead.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { url, open } = e.notification.data || {};
  if (open?.meet && e.action !== "calendar" && String(open.meet).startsWith("https://")) return e.waitUntil(self.clients.openWindow(open.meet));
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (wins) => {
      const win = wins.find((w) => new URL(w.url).origin === location.origin);
      if (!win) return self.clients.openWindow(url || "/");
      await win.focus();
      win.postMessage({ type: "anvil-open", open });
    }),
  );
});

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Bun names bundle output <name>-<8 hash chars>.<ext> and serves it `immutable`, so a cached copy never goes stale.
const HASHED = /-[a-z0-9]{8}\.(js|css|woff2|webmanifest)$/;

const store = (req, res) => {
  if (res.ok && res.type === "basic") {
    const copy = res.clone();
    void caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
};

// A new HTML shell names the current bundle files: drop cached js/css from older builds so the cache does not grow per deploy.
const prune = async (html) => {
  const live = new Set(html.match(/\/[\w.-]+-[a-z0-9]{8}\.(?:js|css)/g));
  if (!live.size) return;
  const c = await caches.open(CACHE);
  for (const k of await c.keys()) {
    const p = new URL(k.url).pathname;
    if (/\.(js|css)$/.test(p) && HASHED.test(p) && !live.has(p)) await c.delete(k);
  }
};

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname === "/ws" || url.pathname === "/sw.js") return;
  if (HASHED.test(url.pathname)) {
    // Cache-first: a hash in the name means the bytes never change.
    e.respondWith(caches.match(req).then((hit) => hit ?? fetch(req).then((res) => store(req, res))));
    return;
  }
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (req.mode === "navigate" && res.ok && res.type === "basic") e.waitUntil(res.clone().text().then(prune));
        return store(req, res);
      })
      .catch(async () => (await caches.match(req)) ?? (req.mode === "navigate" ? await caches.match("/") : undefined) ?? Response.error()),
  );
});
