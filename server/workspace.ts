// Read-only file browser for a session's cwd: GET /api/fs/list and /api/fs/read.
// Trust boundary: `cwd` must be a cwd omp already knows (a session file or a live child); `path` is realpath-resolved
// and must stay inside the realpath of `cwd`, so symlinks/junctions cannot lead out.
import { readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Hub } from "./rpc";
import { fold, listProjects, normPath } from "./scan";

const TEXT_MAX = 1024 * 1024;
const IMAGE_MAX = 10 * 1024 * 1024;
const LIST_MAX = 5000;
const HIDDEN: Record<string, true> = { ".git": true, node_modules: true };
const IMAGES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

export type FsEntry = { name: string; kind: "file" | "dir"; size: number; modified: number };

const fail = (status: number, msg: string) => new Response(msg, { status });

let known: { at: number; set: Set<string> } = { at: 0, set: new Set() };
/** Session cwds (scanned, cached 10 s) plus live children. */
export async function isKnownCwd(cwd: string, hub: Hub): Promise<boolean> {
  const key = normPath(cwd);
  if (hub.list().some((c) => normPath(c.cwd) === key)) return true;
  if (Date.now() - known.at > 10_000) known = { at: Date.now(), set: new Set((await listProjects()).map((p) => normPath(p.cwd))) };
  return known.set.has(key);
}

const real = (p: string): string | undefined => {
  try {
    return realpathSync.native(p);
  } catch {
    return undefined;
  }
};

const inside = (root: string, p: string) => fold(p) === fold(root) || fold(p).startsWith(fold(root.endsWith(sep) ? root : root + sep));

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}

/** Resolve `?cwd=&path=` to real absolute paths, or an error Response. */
async function target(url: URL, hub: Hub): Promise<{ root: string; abs: string } | Response> {
  const cwd = url.searchParams.get("cwd") ?? "";
  const path = url.searchParams.get("path") ?? "";
  if (!cwd || !isAbsolute(cwd) || cwd.includes("\0") || path.includes("\0")) return fail(400, "cwd must be an absolute directory path");
  const root = real(cwd);
  if (!root || !statSync(root).isDirectory()) return fail(400, "cwd must be an existing directory");
  if (!(await isKnownCwd(cwd, hub))) return fail(403, "cwd is not a known session directory");
  const abs = real(resolve(root, path));
  if (!abs) return fail(404, "not found");
  if (!inside(root, abs)) return fail(403, "path escapes cwd");
  return { root, abs };
}

function list(url: URL, t: { root: string; abs: string }): Response {
  let st;
  try {
    st = statSync(t.abs);
  } catch {
    return fail(404, "not found");
  }
  if (!st.isDirectory()) return fail(400, "path is not a directory");
  const all = url.searchParams.get("all") === "1";
  const entries: FsEntry[] = [];
  for (const d of readdirSync(t.abs, { withFileTypes: true })) {
    if (entries.length >= LIST_MAX) break;
    if (!all && HIDDEN[d.name]) continue;
    const full = resolve(t.abs, d.name);
    try {
      if (d.isSymbolicLink()) {
        const r = real(full);
        if (!r || !inside(t.root, r)) continue; // links leading out of cwd are not listed
      }
      const s = statSync(full);
      entries.push({ name: d.name, kind: s.isDirectory() ? "dir" : "file", size: s.isDirectory() ? 0 : s.size, modified: s.mtimeMs });
    } catch {
      // broken link, vanished, or no permission
    }
  }
  entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) : a.kind === "dir" ? -1 : 1));
  return Response.json({ path: relative(t.root, t.abs).split(sep).join("/"), entries });
}

/** Untrusted bytes: never executable in our origin, whatever the type (sandbox CSP + nosniff). */
const SAFE = { "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "no-store", "cross-origin-resource-policy": "same-origin" };

async function read(url: URL, t: { abs: string }): Promise<Response> {
  const st = statSync(t.abs);
  if (!st.isFile()) return fail(400, "path is not a file");
  const name = t.abs.split(sep).pop() ?? "file";
  const dl: Record<string, string> = url.searchParams.get("download") === "1" ? { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } : {};
  const image = IMAGES[extOf(name)];
  const file = Bun.file(t.abs);
  if (image) return st.size > IMAGE_MAX ? fail(413, "image over 10 MB") : new Response(file, { headers: { ...SAFE, ...dl, "content-type": image } });
  const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  if (head.includes(0)) return fail(415, "binary file");
  if (st.size > TEXT_MAX) return fail(413, "text file over 1 MB");
  return new Response(file, { headers: { ...SAFE, ...dl, "content-type": "text/plain; charset=utf-8" } });
}

export async function fsRoute(req: Request, url: URL, hub: Hub): Promise<Response | undefined> {
  if (url.pathname !== "/api/fs/list" && url.pathname !== "/api/fs/read") return undefined;
  if (req.method !== "GET") return fail(405, "method not allowed");
  const t = await target(url, hub);
  if (t instanceof Response) return t;
  return url.pathname === "/api/fs/list" ? list(url, t) : read(url, t);
}
