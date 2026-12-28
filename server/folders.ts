// Anvil-owned folder sidecar: ~/.omp/agent/anvil-web/library.json. Never written into omp's own files.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ApprovalMode, Folder, FolderDefaults } from "../src/lib/protocol";
import { writeAtomic } from "./files";
import { HOME } from "./scan";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type State = {
  version: 1;
  folders: Folder[];
  sessionFolder: Record<string, string>;
  order: Record<string, string[]>;
  archived: string[];
  /** Archived folder ids and "project:<cwd>" keys. */
  archivedScopes: string[];
  /** Anvil-only labels per session id. */
  tags: Record<string, string[]>;
  /** Lineage { childId: parentId } for session files whose parent file is gone (see threads.ts). Endpoints may be ids with no file. */
  links: Record<string, string>;
  /** One-off data migrations already applied. */
  migrations: string[];
};

export const LIBRARY_FILE = join(HOME, ".omp", "agent", "anvil-web", "library.json");

let state: State | undefined;
/** mtime of the file `state` came from: another Anvil server (or a hand edit) changing it forces a reload, so a write never puts back stale state. */
let loadedMtime = -1;
let queue: Promise<unknown> = Promise.resolve();

function load(): State {
  const mtime = existsSync(LIBRARY_FILE) ? statSync(LIBRARY_FILE).mtimeMs : 0;
  if (state && mtime === loadedMtime) return state;
  loadedMtime = mtime;
  const empty: State = { version: 1, folders: [], sessionFolder: {}, order: {}, archived: [], archivedScopes: [], tags: {}, links: {}, migrations: [] };
  if (!mtime) return (state = empty);
  try {
    const v: unknown = JSON.parse(readFileSync(LIBRARY_FILE, "utf8"));
    if (typeof v !== "object" || v === null) throw new Error("not an object");
    const o = v as Record<string, unknown>;
    const folders = (Array.isArray(o.folders) ? o.folders : []).filter(
      (f): f is Folder => typeof f === "object" && f !== null && typeof (f as Folder).id === "string" && typeof (f as Folder).name === "string",
    );
    const sf = typeof o.sessionFolder === "object" && o.sessionFolder !== null ? Object.entries(o.sessionFolder) : [];
    const ids = new Set(folders.map((f) => f.id));
    const ord = typeof o.order === "object" && o.order !== null ? Object.entries(o.order) : [];
    state = {
      version: 1,
      folders: folders.map((f) => ({ id: f.id, name: f.name, ...(f.defaults && Object.keys(f.defaults).length ? { defaults: f.defaults } : {}) })),
      sessionFolder: Object.fromEntries(sf.filter((e): e is [string, string] => typeof e[1] === "string" && ids.has(e[1]))),
      order: Object.fromEntries(ord.filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((x) => typeof x === "string"))),
      archived: Array.isArray(o.archived) ? o.archived.filter((x): x is string => typeof x === "string") : [],
      archivedScopes: Array.isArray(o.archivedScopes) ? o.archivedScopes.filter((x): x is string => typeof x === "string") : [],
      tags: Object.fromEntries(
        (typeof o.tags === "object" && o.tags !== null ? Object.entries(o.tags) : []).filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((x) => typeof x === "string")),
      ),
      links: Object.fromEntries((typeof o.links === "object" && o.links !== null ? Object.entries(o.links) : []).filter((e): e is [string, string] => typeof e[1] === "string")),
      migrations: Array.isArray(o.migrations) ? o.migrations.filter((x): x is string => typeof x === "string") : [],
    };
  } catch {
    // keep the evidence; start empty
    try {
      renameSync(LIBRARY_FILE, `${LIBRARY_FILE}.corrupt-${Date.now()}`);
    } catch {
      // cannot move it: next write would overwrite, but nothing better to do
    }
    state = empty;
  }
  return migrate(state ?? empty);
}

/**
 * "bridge-0818e": the OMP Web UI chat's 10-28T08-09 file (id 01a1818e-...) was deleted; its child (10-28T08-31) names it as parent.
 * Restore the edge to the file it was branched from (10-27T10-07).
 */
function migrate(s: State): State {
  if (s.migrations.includes("bridge-0818e")) return s;
  const next: State = { ...s, links: { ...s.links }, migrations: [...s.migrations, "bridge-0818e"] };
  next.links["01a1818e-86c7-76c9-9d06-ba186e349daa"] ??= "01a17cd4-275f-7373-a70d-b06b91047270";
  if (existsSync(LIBRARY_FILE)) save(next);
  return (state = next);
}

function save(s: State): void {
  mkdirSync(dirname(LIBRARY_FILE), { recursive: true });
  writeAtomic(LIBRARY_FILE, JSON.stringify(s, null, 2));
  loadedMtime = statSync(LIBRARY_FILE).mtimeMs;
}

/** Serialised read-modify-write. `fn` validates before mutating (throw HttpError to abort). */
function mutate<T>(fn: (s: State) => T): Promise<T> {
  const run = async () => {
    const s = load();
    const next: State = {
      version: 1,
      folders: s.folders.map((f) => ({ ...f })),
      sessionFolder: { ...s.sessionFolder },
      order: { ...s.order },
      archived: [...s.archived],
      archivedScopes: [...s.archivedScopes],
      tags: { ...s.tags },
      links: { ...s.links },
      migrations: [...s.migrations],
    };
    const out = fn(next);
    save(next);
    state = next;
    return out;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

export function folderState(): Omit<State, "version"> {
  return load();
}

export function cleanName(v: unknown): string {
  const name = typeof v === "string" ? v.trim() : "";
  if (name.length < 1 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, "name must be 1..80 characters, no control characters");
  return name;
}

export const createFolder = (name: string): Promise<Folder> =>
  mutate((s) => {
    const f = { id: `f_${crypto.randomUUID().slice(0, 8)}`, name };
    s.folders.push(f);
    return f;
  });

export const renameFolder = (id: string, name: string): Promise<void> =>
  mutate((s) => {
    const f = s.folders.find((x) => x.id === id);
    if (!f) throw new HttpError(404, "unknown folder");
    f.name = name;
  });

export const deleteFolder = (id: string): Promise<void> =>
  mutate((s) => {
    if (!s.folders.some((x) => x.id === id)) throw new HttpError(404, "unknown folder");
    s.folders = s.folders.filter((x) => x.id !== id);
    for (const [sid, fid] of Object.entries(s.sessionFolder)) if (fid === id) delete s.sessionFolder[sid];
    delete s.order[id];
    s.archivedScopes = s.archivedScopes.filter((x) => x !== id);
  });

/** Writes to a thread go to its tip; `rest` (the thread's other files) are cleared so an old value cannot resurface. */
export const assignFolder = (sessionId: string, folderId: string | null, rest: string[] = []): Promise<void> =>
  mutate((s) => {
    if (folderId !== null && !s.folders.some((x) => x.id === folderId)) throw new HttpError(404, "unknown folder");
    for (const id of rest) delete s.sessionFolder[id];
    if (folderId === null) delete s.sessionFolder[sessionId];
    else s.sessionFolder[sessionId] = folderId;
  });

/** `scope` is "pinned" or a folder id (manual session order), or "folders" (the folder list's own order). */
export const setOrder = (scope: string, ids: string[]): Promise<void> =>
  mutate((s) => {
    if (scope === "folders") {
      const rank = new Map([...new Set(ids)].map((id, i) => [id, i]));
      // Folders missing from `ids` (created meanwhile) keep their relative order at the end.
      s.folders = [...s.folders].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
      return;
    }
    if (scope !== "pinned" && !s.folders.some((x) => x.id === scope)) throw new HttpError(404, "unknown folder");
    s.order[scope] = [...new Set(ids)];
  });

export const setArchived = (sessionId: string, archived: boolean, rest: string[] = []): Promise<void> =>
  mutate((s) => {
    s.archived = s.archived.filter((x) => x !== sessionId && !rest.includes(x));
    if (archived) s.archived.push(sessionId);
  });

/** `scope` is a folder id or "project:<cwd>". */
export const setScopeArchived = (scope: string, archived: boolean): Promise<void> =>
  mutate((s) => {
    if (!scope.startsWith("project:") && !s.folders.some((x) => x.id === scope)) throw new HttpError(404, "unknown folder");
    s.archivedScopes = s.archivedScopes.filter((x) => x !== scope);
    if (archived) s.archivedScopes.push(scope);
  });

export const setTags = (sessionId: string, tags: string[], rest: string[] = []): Promise<void> =>
  mutate((s) => {
    for (const id of rest) delete s.tags[id];
    if (tags.length) s.tags[sessionId] = tags;
    else delete s.tags[sessionId];
  });

/** Record that `childId`'s file continues `parentId`'s, so the lineage outlives either file. No-op when already known. */
export async function addLink(childId: string, parentId: string): Promise<void> {
  if (childId === parentId || load().links[childId]) return;
  await mutate((s) => void (s.links[childId] ??= parentId));
}

/** Drop every Anvil record of a deleted session. `heir` (the thread's next newest file) takes over its folder, tags, archived flag and order slot. */
export const forgetSession = (sessionId: string, heir?: string): Promise<void> =>
  mutate((s) => {
    if (heir) {
      const f = s.sessionFolder[sessionId];
      if (f && !s.sessionFolder[heir]) s.sessionFolder[heir] = f;
      const t = s.tags[sessionId];
      if (t && !s.tags[heir]) s.tags[heir] = t;
      if (s.archived.includes(sessionId) && !s.archived.includes(heir)) s.archived.push(heir);
    }
    delete s.sessionFolder[sessionId];
    delete s.tags[sessionId];
    s.archived = s.archived.filter((x) => x !== sessionId);
    for (const [k, ids] of Object.entries(s.order)) s.order[k] = [...new Set(ids.map((x) => (x === sessionId && heir ? heir : x)))].filter((x) => x !== sessionId);
  });

/** `{}` clears. */
export const setFolderDefaults = (id: string, defaults: FolderDefaults): Promise<void> =>
  mutate((s) => {
    const f = s.folders.find((x) => x.id === id);
    if (!f) throw new HttpError(404, "unknown folder");
    if (Object.keys(defaults).length) f.defaults = defaults;
    else delete f.defaults;
  });

/** Trim, lowercase, collapse spaces, dedupe. 1..32 chars each, max 20. */
export function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 20 || !v.every((x) => typeof x === "string")) throw new HttpError(400, "tags must be an array of at most 20 strings");
  const out = new Set<string>();
  for (const raw of v as string[]) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (t.length < 1 || t.length > 32 || /[\u0000-\u001f\u007f]/.test(t)) throw new HttpError(400, "each tag must be 1..32 characters, no control characters");
    out.add(t);
  }
  return [...out];
}

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max", "auto"];
export const APPROVAL_MODES: ApprovalMode[] = ["always-ask", "always-ask-cached", "write", "yolo"];

/** Validates model / thinking / approvalMode; unknown keys dropped. Throws HttpError 400. */
export function cleanDefaults(v: unknown): FolderDefaults {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new HttpError(400, "defaults must be an object");
  const o = v as Record<string, unknown>;
  const out: FolderDefaults = {};
  if (o.model !== undefined) {
    if (typeof o.model !== "string" || !o.model || o.model.length > 200 || /\s/.test(o.model) || o.model.startsWith("-")) throw new HttpError(400, "model must be a non-empty selector without whitespace");
    out.model = o.model;
  }
  if (o.thinking !== undefined) {
    if (typeof o.thinking !== "string" || !THINKING_LEVELS.includes(o.thinking)) throw new HttpError(400, `thinking must be one of ${THINKING_LEVELS.join("|")}`);
    out.thinking = o.thinking;
  }
  if (o.approvalMode !== undefined) {
    if (typeof o.approvalMode !== "string" || !APPROVAL_MODES.includes(o.approvalMode as ApprovalMode)) throw new HttpError(400, `approvalMode must be one of ${APPROVAL_MODES.join("|")}`);
    out.approvalMode = o.approvalMode as ApprovalMode;
  }
  return out;
}
