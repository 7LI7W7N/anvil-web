// Library store: one fetch shared by LibraryView and LibraryTree. Every mutation endpoint returns a fresh Library.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { useLiveSessions } from "../lib/live";
import type { Folder, FolderDefaults, Library, LibrarySession } from "../lib/protocol";

type State = { lib: Library | null; error: string | null; loading: boolean };

let state: State = { lib: null, error: null, loading: false };
const subs = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  for (const f of subs) f();
};

let inflight: Promise<void> | null = null;
let again = false;
function reload(): Promise<void> {
  if (inflight) {
    again = true; // a mutation landed while fetching: fetch once more after
    return inflight;
  }
  set({ loading: true });
  inflight = api
    .library()
    .then(lib => set({ lib, error: null, loading: false }))
    .catch((e: unknown) => set({ error: e instanceof Error ? e.message : String(e), loading: false }))
    .finally(() => {
      inflight = null;
      if (again) {
        again = false;
        void reload();
      }
    });
  return inflight;
}

const apply = (lib: Library) => set({ lib, error: null });

export const actions = {
  rename: (id: string, title: string) => api.rename(id, title).then(apply),
  pin: (id: string, pinned: boolean) => api.pin(id, pinned).then(apply),
  move: (id: string, folderId: string | null) => api.moveToFolder(id, folderId).then(apply),
  archive: (id: string, archived: boolean) => api.archive(id, archived).then(apply),
  archiveScope: (scope: string, archived: boolean) => api.archiveScope(scope, archived).then(apply),
  reorder: (scope: string, ids: string[]) => {
    if (state.lib) set({ lib: { ...state.lib, order: { ...state.lib.order, [scope]: ids } } }); // optimistic: no snap-back during the round trip
    return api.reorder(scope, ids).then(apply, (e: unknown) => (void reload(), Promise.reject(e)));
  },
  /** Moves folder `id` before or after folder `over` (the full list, archived folders included, is what gets saved). */
  moveFolder: (id: string, over: string, after: boolean) => {
    const lib = state.lib;
    if (!lib || id === over) return Promise.resolve();
    const ids = lib.folders.map(f => f.id).filter(x => x !== id);
    ids.splice(ids.indexOf(over) + (after ? 1 : 0), 0, id);
    const byId = new Map(lib.folders.map(f => [f.id, f]));
    set({ lib: { ...lib, folders: ids.flatMap(x => byId.get(x) ?? []) } }); // optimistic
    return api.reorder("folders", ids).then(apply, (e: unknown) => (void reload(), Promise.reject(e)));
  },
  createFolder: async (name: string): Promise<Folder> => {
    const f = await api.createFolder(name);
    await reload();
    return f;
  },
  renameFolder: (id: string, name: string) => api.renameFolder(id, name).then(apply),
  deleteFolder: (id: string) => api.deleteFolder(id).then(apply),
  setTags: (id: string, tags: string[]) => api.setTags(id, tags).then(apply),
  deleteSession: (id: string) => api.deleteSession(id).then(apply),
  setFolderDefaults: (id: string, defaults: FolderDefaults) => api.setFolderDefaults(id, defaults).then(apply),
};

const subscribe = (cb: () => void) => (subs.add(cb), () => subs.delete(cb));
export function useLibrary() {
  const s = useSyncExternalStore(subscribe, () => state);
  const live = useLiveSessions();
  const files = live.map(l => l.sessionFile).join("|");
  const seen = useRef<string | null>(null);
  useEffect(() => {
    // Hooks mounting together share one fetch; a live session switching file (fork/branch) adds a library entry, so that refetches.
    void (seen.current === null && inflight ? inflight : reload());
    seen.current = files;
  }, [files]);
  return { ...s, reload };
}

// ── shared helpers ──

/** What is being dragged (HTML5 DnD dataTransfer is unreadable during dragover): a session id, or a folder id. */
export const drag: { id: string | null; folder: string | null } = { id: null, folder: null };

export const projectName = (cwd: string) => cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || cwd;

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
export function liveKeyFor(s: LibrarySession, live: { key: string; sessionFile?: string; sessionId?: string }[]): string | undefined {
  return live.find(l => (l.sessionId && l.sessionId === s.id) || (l.sessionFile && norm(l.sessionFile) === norm(s.path)))?.key;
}

export function age(ms: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - ms) / 60000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 60) return `${d}d`;
  return `${Math.round(d / 30)}mo`;
}

export function size(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

export function bucket(ms: number, now = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= day) return "Today";
  if (ms >= day - 86400000) return "Yesterday";
  if (ms >= day - 6 * 86400000) return "This week";
  return "Earlier";
}

/** Hidden from normal views: an older version of a thread, archived itself, or inside an archived folder or project. */
export function isHidden(s: LibrarySession, archivedScopes: readonly string[]): boolean {
  return !s.tip || s.archived || (s.folderId !== null && archivedScopes.includes(s.folderId)) || archivedScopes.includes(`project:${s.cwd}`);
}

/** "archive" shows only archived tips. Opening an archived folder or project shows its members; every other scope hides them. Older versions are in no scope. */
export function inScope(s: LibrarySession, folderId: string | undefined, archivedScopes: readonly string[]): boolean {
  if (!s.tip) return false;
  if (folderId === "archive") return isHidden(s, archivedScopes);
  const member = !folderId || (folderId === "pinned" ? s.pinned : folderId.startsWith("tag:") ? s.tags.includes(folderId.slice(4)) : folderId.startsWith("project:") ? s.cwd === folderId.slice(8) : s.folderId === folderId);
  if (!member) return false;
  if (folderId && archivedScopes.includes(folderId)) return !s.archived;
  return !isHidden(s, archivedScopes);
}
