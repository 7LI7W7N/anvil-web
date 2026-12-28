// PWA files from public/. The manifest is bundled by Bun via index.html (hashed URL, correct content type); the service worker needs root scope and the manifest's icons need stable URLs, so those get explicit routes.
const PUBLIC = new URL("../public/", import.meta.url);
const ICONS = new Set(["icon-192.png", "icon-512.png", "maskable-512.png", "apple-touch-icon.png"]);

const file = (path: string, type: string, cache = "no-cache") => () => new Response(Bun.file(new URL(path, PUBLIC)), { headers: { "content-type": type, "cache-control": cache } });

export const pwaRoutes = {
  "/sw.js": file("sw.js", "text/javascript; charset=utf-8"),
  "/icons/:name": (req: Request & { params: { name: string } }) =>
    ICONS.has(req.params.name) ? file(`icons/${req.params.name}`, "image/png", "public, max-age=86400")() : new Response("not found", { status: 404 }),
};
