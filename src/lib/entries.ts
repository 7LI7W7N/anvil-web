// Maps a transcript user message to its omp session entry ids (needed by `branch` / `fork`).
// The transcript carries no ids, so ask `get_entries` and match the active branch.
import { normalize, textOf, type Msg } from "../chat/model";
import { isRec } from "./util";

/** `entryId`: the user message (branch point). `turnEnd`: last message entry of its turn (fork point that keeps the reply). */
export type BranchUser = { entryId: string; turnEnd: string; text: string };

/** User-message entries on the active branch, oldest first: walk `parentId` from the leaf (entries also hold abandoned branches). */
export function branchUsers(entries: readonly unknown[], leafId: string | null): BranchUser[] {
  const byId = new Map<string, Record<string, unknown>>();
  for (const e of entries) if (isRec(e) && typeof e.id === "string") byId.set(e.id, e);
  const path: { id: string; user?: string }[] = [];
  for (let e = leafId ? byId.get(leafId) : undefined; e; e = typeof e.parentId === "string" ? byId.get(e.parentId) : undefined) {
    if (e.type !== "message") continue;
    const m = normalize(e.message);
    if (m) path.push({ id: e.id as string, user: m.role === "user" ? textOf(m.content) : undefined });
  }
  path.reverse();
  const out: BranchUser[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    if (p?.user === undefined) continue;
    let end = i;
    while (path[end + 1] && path[end + 1]?.user === undefined) end++;
    out.push({ entryId: p.id, turnEnd: path[end]?.id ?? p.id, text: p.user });
  }
  return out;
}

/** Branch entry for `messages[index]`. Counts user messages from the newest end, so a compacted transcript (older ones missing) still lines up. */
export function findUser(messages: readonly Msg[], index: number, branch: readonly BranchUser[]): BranchUser {
  const m = messages[index];
  if (m?.role !== "user") throw new Error("Not a user message");
  let later = 0;
  for (let i = index + 1; i < messages.length; i++) if (messages[i]?.role === "user") later++;
  const hit = branch[branch.length - 1 - later];
  if (!hit || hit.text.trim() !== textOf(m.content).trim()) throw new Error("Message no longer matches the session history");
  return hit;
}
