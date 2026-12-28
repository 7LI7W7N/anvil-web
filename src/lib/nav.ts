import { useSyncExternalStore } from "react";

export type View =
  | { kind: "home" }
  | { kind: "live"; key: string }
  | { kind: "file"; path: string; cwd: string } // read-only past session; "Continue" spawns omp with --resume
  | { kind: "settings" }
  // folderId: a folder id, "pinned", "archive", "tag:<name>", or "project:<cwd>". rename: open that folder's name editor.
  | { kind: "library"; folderId?: string; query?: string; rename?: boolean }
  | { kind: "meetings"; id?: string } // id: one meeting's transcript; omitted = list + live recorder
  | { kind: "github" }
  | { kind: "local" }
  | { kind: "tabs" }
  | { kind: "mcp" }
  | { kind: "skills" }
  | { kind: "calendar" };

let view: View = { kind: "home" };
const subs = new Set<() => void>();

export function go(next: View) {
  view = next;
  for (const f of subs) f();
}

export function useView(): View {
  return useSyncExternalStore(
    (cb) => (subs.add(cb), () => subs.delete(cb)),
    () => view,
  );
}
