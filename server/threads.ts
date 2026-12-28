// Groups session files into threads: omp starts a new file for the same conversation on lease conflict (parentSession = id)
// and on Edit/Regenerate/Fork/Handoff (parentSession = path). One thread = one library row (its newest file, the tip).
import type { SessionSummary } from "../src/lib/protocol";
import { normPath } from "./scan";

export type ThreadInfo = { threadId: string; tip: boolean; /** member ids, newest first */ versions: string[] };
type Member = Pick<SessionSummary, "id" | "path" | "parent" | "created" | "active">;

/**
 * `links`: extra { childId: parentId } edges for lineage whose file is gone; endpoints may be ids with no file.
 * threadId = oldest member's id. Tip = the member with the newest conversation message (`active`; tie: newest `created`).
 * Not mtime: a rename rewrites the title slot of every member at once.
 */
export function threads(sessions: Member[], links: Record<string, string> = {}): Map<string, ThreadInfo> {
  const root = new Map<string, string>();
  const find = (x: string): string => {
    let r = root.get(x) ?? x;
    while (r !== (root.get(r) ?? r)) r = root.get(r) as string;
    root.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => root.set(find(a), find(b));

  const byId = new Set(sessions.map((s) => s.id));
  const byPath = new Map(sessions.map((s) => [normPath(s.path), s.id]));
  for (const s of sessions) {
    if (!s.parent) continue;
    // A parent that is no member stays a ghost node so `links` can bridge it; a path ghost is named by the id in its file name (`<ts>_<id>.jsonl`).
    const ghost = /_([^_\\/]+)\.jsonl$/.exec(s.parent)?.[1] ?? s.parent;
    union(s.id, byId.has(s.parent) ? s.parent : (byPath.get(normPath(s.parent)) ?? ghost));
  }
  for (const [child, parent] of Object.entries(links)) union(child, parent);

  const groups = new Map<string, Member[]>();
  for (const s of sessions) {
    const g = groups.get(find(s.id));
    if (g) g.push(s);
    else groups.set(find(s.id), [s]);
  }
  const out = new Map<string, ThreadInfo>();
  for (const g of groups.values()) {
    const threadId = (g.reduce((a, b) => (b.created < a.created ? b : a)) as Member).id;
    const versions = g.toSorted((a, b) => b.active - a.active || b.created - a.created).map((s) => s.id);
    for (const id of versions) out.set(id, { threadId, tip: id === versions[0], versions });
  }
  return out;
}
