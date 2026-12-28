// Session library: listing (picker parity), full-text search, and the write routes.
import type { Library, LibrarySession, SearchHit, SessionSummary } from "../src/lib/protocol";
import { heldSessions, renameOffline } from "./cli";
import { assignFolder, cleanDefaults, cleanName, cleanTags, createFolder, deleteFolder, folderState, HttpError, renameFolder, setArchived, setFolderDefaults, setOrder, setScopeArchived, setTags } from "./folders";
import { deleteSession, exportSession, readPins, writePins } from "./session-ops";
import type { Hub } from "./rpc";
import { invalidate, listSessions, normPath } from "./scan";
import { threads, type ThreadInfo } from "./threads";
import { readFileSync } from "node:fs";

import { isRec, readJson, type Rec } from "../src/lib/util";

// ---- per-file text index -------------------------------------------------------------------------------------

const MAX_TEXT = 512 * 1024;
const BIG_LINE = 100_000;
type Indexed = { mtimeMs: number; size: number; text: string; lc: string; hasAssistant: boolean };
const index = new Map<string, Indexed>();

function blocksText(c: unknown): string {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((b) => (isRec(b) && b.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join(" ");
}

/** user + assistant text blocks of the active branch (leaf = last entry with an id, walked up via parentId). */
function extract(path: string): { text: string; hasAssistant: boolean } {
  const parent = new Map<string, string | null>();
  const msg = new Map<string, { role: string; text: string }>();
  let leaf: string | undefined;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    const head = line.slice(0, 300);
    const isMsg = /"role":"(?:user|assistant)"/.test(head);
    let id: string | undefined;
    let pid: string | null = null;
    let e: Rec | undefined;
    if (line.length < BIG_LINE || isMsg) {
      try {
        const v: unknown = JSON.parse(line);
        if (!isRec(v)) continue;
        e = v;
        id = typeof v.id === "string" ? v.id : undefined;
        pid = typeof v.parentId === "string" ? v.parentId : null;
      } catch {
        continue;
      }
    } else {
      id = /"id":"([^"]+)"/.exec(head)?.[1];
      pid = /"parentId":"([^"]+)"/.exec(head)?.[1] ?? null;
    }
    if (!id) continue;
    parent.set(id, pid);
    leaf = id;
    if (e?.type === "message" && isRec(e.message) && (e.message.role === "user" || e.message.role === "assistant")) {
      msg.set(id, { role: e.message.role, text: blocksText(e.message.content) });
    }
  }
  const chain: string[] = [];
  for (let id = leaf, n = 0; id && n < 1_000_000; id = parent.get(id) ?? undefined, n++) chain.push(id);
  let text = "";
  let hasAssistant = false;
  for (const id of chain.reverse()) {
    const m = msg.get(id);
    if (!m) continue;
    if (m.role === "assistant") hasAssistant = true;
    if (text.length < MAX_TEXT) text += `${m.text}\n`;
  }
  return { text: text.slice(0, MAX_TEXT), hasAssistant };
}

function indexed(s: SessionSummary): Indexed | undefined {
  const hit = index.get(s.path);
  if (hit && hit.mtimeMs === s.modified && hit.size === s.size) return hit;
  try {
    const { text, hasAssistant } = extract(s.path);
    const rec = { mtimeMs: s.modified, size: s.size, text, lc: text.toLowerCase(), hasAssistant };
    index.set(s.path, rec);
    return rec;
  } catch {
    return undefined;
  }
}

/** Build the index in the background, yielding between files so the server stays responsive. */
export async function warmIndex(): Promise<void> {
  for (const s of await listSessions()) {
    indexed(s);
    await Bun.sleep(0);
  }
}

// ---- listing -------------------------------------------------------------------------------------------------

/** Sessions picker parity keeps (empty untitled stubs dropped unless pinned), with their thread grouping. */
async function threaded() {
  const [all, pins] = [await listSessions(), readPins()];
  // omp's isEmptySession: no title, no first prompt, no assistant turn
  const kept = all.filter((s) => pins.has(s.id) || s.title !== "Untitled" || indexed(s)?.hasAssistant);
  return { kept, pins, th: threads(kept, folderState().links) };
}

/** The file a write to `id`'s thread lands on, and the thread's other files. 404 for an unknown session. */
async function tipOf(id: string): Promise<{ tip: string; rest: string[] }> {
  const v = (await threaded()).th.get(id)?.versions;
  if (!v) await find(id); // a dropped stub is its own thread
  return { tip: v?.[0] ?? id, rest: v?.slice(1) ?? [] };
}

/** Folder id of `id`'s thread: the tip's own, else the newest other file that has one (as library() resolves it). */
export async function threadFolderId(id: string): Promise<string | undefined> {
  const { sessionFolder } = folderState();
  return ((await threaded()).th.get(id)?.versions ?? [id]).map((v) => sessionFolder[v]).find((f) => f !== undefined);
}

export async function library(): Promise<Library> {
  const { kept, pins, th } = await threaded();
  const { folders, sessionFolder, order, archived, archivedScopes, tags } = folderState();
  const hidden = new Set(archived);
  const sessions: LibrarySession[] = [];
  for (const s of kept) {
    const t = th.get(s.id) as ThreadInfo;
    // Effective metadata: the tip's own value, else the newest other file that has one.
    const own = <T>(get: (id: string) => T | undefined): T | undefined => t.versions.map(get).find((v) => v !== undefined);
    sessions.push({
      ...s,
      pinned: t.versions.some((id) => pins.has(id)),
      folderId: own((id) => sessionFolder[id]) ?? null,
      archived: t.versions.some((id) => hidden.has(id)),
      tags: own((id) => (tags[id]?.length ? tags[id] : undefined)) ?? [],
      threadId: t.threadId,
      tip: t.tip,
      versions: t.versions.length,
    });
  }
  sessions.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.modified - a.modified);
  // A manual-order slot held by any file of a thread is the tip's.
  const tipOfId = (id: string) => th.get(id)?.versions[0] ?? id;
  const ordered = Object.fromEntries(Object.entries(order).map(([scope, ids]) => [scope, scope === "folders" ? ids : [...new Set(ids.map(tipOfId))]]));
  return { sessions, folders: folders.map((f) => ({ ...f })), order: ordered, archivedScopes: [...archivedScopes] };
}

// ---- search --------------------------------------------------------------------------------------------------

const SNIPPET = 120;
function snippet(text: string, lc: string, at: number, len: number): string {
  const from = Math.max(0, at - Math.floor((SNIPPET - len) / 2));
  return text.slice(from, from + SNIPPET).replace(/\s+/g, " ").trim();
}

export async function search(q: string): Promise<SearchHit[]> {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const whole = terms.join(" ");
  const lib = await library();
  const hits: { hit: SearchHit; rank: number; modified: number }[] = [];
  for (const s of lib.sessions) {
    const title = s.title.toLowerCase();
    const cwd = s.cwd.toLowerCase();
    const id = s.id.toLowerCase();
    const body = indexed(s)?.lc ?? "";
    const tagText = s.tags.join(" ");
    if (!terms.every((t) => title.includes(t) || cwd.includes(t) || id.includes(t) || tagText.includes(t) || body.includes(t))) continue;
    const t0 = terms[0] as string;
    let hit: SearchHit;
    let at: number;
    if ((at = title.indexOf(t0)) >= 0) hit = { id: s.id, field: "title", snippet: snippet(s.title, title, at, t0.length) };
    else if ((at = cwd.indexOf(t0)) >= 0) hit = { id: s.id, field: "cwd", snippet: snippet(s.cwd, cwd, at, t0.length) };
    else if (id.includes(t0)) hit = { id: s.id, field: "id", snippet: s.id };
    else if (s.tags.some((t) => t.includes(t0))) hit = { id: s.id, field: "tag", snippet: s.tags.find((t) => t.includes(t0)) as string };
    else {
      at = body.indexOf(t0);
      hit = { id: s.id, field: "message", snippet: at >= 0 ? snippet(indexed(s)?.text ?? "", body, at, t0.length) : s.title };
    }
    const rank = title === whole ? 2 : terms.every((t) => title.includes(t)) ? 1 : 0;
    hits.push({ hit, rank, modified: s.modified });
  }
  hits.sort((a, b) => b.rank - a.rank || b.modified - a.modified);
  // A hit on an older file is a hit on its thread's row: the tip. Best-ranked hit per thread wins.
  const tipId = new Map(lib.sessions.filter((s) => s.tip).map((s) => [s.threadId, s.id]));
  const threadOf = new Map(lib.sessions.map((s) => [s.id, s.threadId]));
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const { hit } of hits) {
    const id = tipId.get(threadOf.get(hit.id) as string) ?? hit.id;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...hit, id });
  }
  return out.slice(0, 200);
}

// ---- writes --------------------------------------------------------------------------------------------------

async function find(id: string): Promise<SessionSummary> {
  const s = (await listSessions()).find((x) => x.id === id);
  if (!s) throw new HttpError(404, "unknown session");
  return s;
}

/** Pin the thread's tip; unpin every pinned file of the thread. */
async function setPin(id: string, want: boolean): Promise<void> {
  const { tip, rest } = await tipOf(id);
  const pins = readPins();
  for (const m of want ? [tip] : [tip, ...rest]) pins[want ? "add" : "delete"](m);
  writePins(pins);
}

async function setTitle(hub: Hub, id: string, title: string): Promise<void> {
  const s = await find(id);
  const live = hub.list().find((l) => l.status !== "exited" && (l.sessionId === id || (l.sessionFile && normPath(l.sessionFile) === normPath(s.path))));
  if (live) {
    const r = await hub.get(live.key)?.command({ type: "set_session_name", name: title });
    if (!r?.ok) throw new HttpError(502, r?.error ?? "live session did not accept the rename");
    invalidate(s.path);
    return;
  }
  if ((await heldSessions([id])).has(id)) throw new HttpError(409, "Session is open in another omp process");
  try {
    await renameOffline(s.cwd, s.path, title);
  } catch (e) {
    throw new HttpError(502, e instanceof Error ? e.message : "omp rejected the title");
  } finally {
    invalidate(s.path);
  }
}

function field(body: unknown, key: string): unknown {
  return isRec(body) ? body[key] : undefined;
}

/** Returns undefined for paths it does not own. */
export async function libraryRoute(req: Request, url: URL, hub: Hub): Promise<Response | undefined> {
  const p = url.pathname;
  const m = req.method;
  const session = /^\/api\/sessions\/([^/]+)\/(pin|title|folder|archive|tags)$/.exec(p);
  const sdel = /^\/api\/sessions\/([^/]+)$/.exec(p);
  const sexp = /^\/api\/sessions\/([^/]+)\/export$/.exec(p);
  const folder = /^\/api\/folders\/([^/]+)$/.exec(p);
  const fdef = /^\/api\/folders\/([^/]+)\/defaults$/.exec(p);
  if (!(p === "/api/library" || p === "/api/search" || p === "/api/folders" || p === "/api/order" || p === "/api/scopes/archive" || session || sdel || sexp || folder || fdef)) return undefined;
  try {
    const body = m === "PUT" || m === "POST" ? await readJson(req) : undefined;
    if (p === "/api/library" && m === "GET") return Response.json(await library());
    if (p === "/api/search" && m === "GET") return Response.json(await search(url.searchParams.get("q") ?? ""));
    if (p === "/api/folders" && m === "POST") return Response.json(await createFolder(cleanName(field(body, "name"))));
    if (p === "/api/order" && m === "PUT") {
      const scope = field(body, "scope");
      const ids = field(body, "ids");
      if (typeof scope !== "string" || !Array.isArray(ids) || ids.length > 5000 || !ids.every((x) => typeof x === "string")) throw new HttpError(400, "scope must be a string and ids a string array");
      const { th } = await threaded();
      await setOrder(scope, scope === "folders" ? ids : ids.map((id) => th.get(id)?.versions[0] ?? id));
      return Response.json(await library());
    }
    if (p === "/api/scopes/archive" && m === "PUT") {
      const scope = field(body, "scope");
      const archived = field(body, "archived");
      if (typeof scope !== "string" || !scope || typeof archived !== "boolean") throw new HttpError(400, "scope must be a non-empty string and archived a boolean");
      await setScopeArchived(scope, archived);
      return Response.json(await library());
    }
    if (folder && m === "PUT") {
      await renameFolder(decodeURIComponent(folder[1] as string), cleanName(field(body, "name")));
      return Response.json(await library());
    }
    if (folder && m === "DELETE") {
      await deleteFolder(decodeURIComponent(folder[1] as string));
      return Response.json(await library());
    }
    if (sdel && m === "DELETE") {
      const id = decodeURIComponent(sdel[1] as string);
      const { tip, rest } = await tipOf(id);
      // Only this file goes; deleting the tip hands the thread to the next newest file.
      await deleteSession(hub, id, tip === id ? rest[0] : undefined);
      return Response.json(await library());
    }
    if (sexp && m === "GET") return await exportSession(decodeURIComponent(sexp[1] as string), url.searchParams.get("format") ?? "");
    if (fdef && m === "PUT") {
      const defaults = cleanDefaults(field(body, "defaults"));
      await setFolderDefaults(decodeURIComponent(fdef[1] as string), defaults);
      return Response.json(await library());
    }
    if (session && m === "PUT") {
      const id = decodeURIComponent(session[1] as string);
      if (session[2] === "pin") {
        const pinned = field(body, "pinned");
        if (typeof pinned !== "boolean") throw new HttpError(400, "pinned must be a boolean");
        await setPin(id, pinned);
      } else if (session[2] === "title") {
        const t = field(body, "title");
        const title = typeof t === "string" ? t.trim() : "";
        if (title.length < 1 || title.length > 200 || /[\r\n]/.test(title)) throw new HttpError(400, "title must be 1..200 characters on a single line");
        await setTitle(hub, (await tipOf(id)).tip, title);
      } else if (session[2] === "archive") {
        const archived = field(body, "archived");
        if (typeof archived !== "boolean") throw new HttpError(400, "archived must be a boolean");
        const { tip, rest } = await tipOf(id);
        await setArchived(tip, archived, rest);
      } else if (session[2] === "tags") {
        const tags = cleanTags(field(body, "tags"));
        const { tip, rest } = await tipOf(id);
        await setTags(tip, tags, rest);
      } else {
        const f = field(body, "folderId");
        if (f !== null && typeof f !== "string") throw new HttpError(400, "folderId must be a string or null");
        const { tip, rest } = await tipOf(id);
        await assignFolder(tip, f, rest);
      }
      return Response.json(await library());
    }
    return new Response("method not allowed", { status: 405 });
  } catch (e) {
    if (e instanceof HttpError) return new Response(e.message, { status: e.status });
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 });
  }
}
