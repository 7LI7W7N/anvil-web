// Per-file change history of a transcript: every edit / write / ast_edit call grouped by the file it changes, in order. Pure.
import { isRec, str } from "../../lib/util";
import { toDiff, type FileDiff } from "../../workspace/diff";
import { textOf, type Msg, type Part, type ToolResultMsg } from "../model";

export const CHANGE_TOOLS: ReadonlySet<string> = new Set(["edit", "write", "ast_edit"]);

/** One change to a file: what the call carried, enough to draw its window again. */
export type Change = {
  callId: string;
  name: string;
  args: unknown;
  details?: unknown;
  result?: readonly Part[];
  status: "running" | "done" | "error";
  /** Tab tooltip: what the change did, such as "update +3 −1". */
  title: string;
};

export type ChangeHistory = {
  /** Call id -> every change to the same file (in call order). Only files changed by 2+ calls appear. */
  byCall: ReadonlyMap<string, readonly Change[]>;
  /** How many change calls the transcript holds; a different value means files may have changed on disk. */
  version: number;
};

export const NO_HISTORY: ChangeHistory = { byCall: new Map(), version: 0 };

const DRIVE = /^[a-z]:\//i;

/** Path as a map key: forward slashes, no `./`, relative to `cwd` when inside it, lower-case on Windows drive paths. */
export function pathKey(path: string, cwd?: string): string {
  const slash = (s: string) => s.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  let p = slash(path).replace(/^\.\//, "");
  const root = cwd ? slash(cwd).replace(/\/$/, "") : "";
  const win = DRIVE.test(p) || DRIVE.test(root);
  if (root && p.toLowerCase().startsWith(`${root.toLowerCase()}/`)) p = p.slice(root.length + 1);
  return win ? p.toLowerCase() : p;
}

function summary(name: string, files: readonly FileDiff[] | undefined, status: Change["status"]): string {
  if (status === "error") return "failed";
  const f = files?.[0];
  if (!f) return name;
  if (name === "write") return `write · ${f.added} lines`;
  return `${f.op ?? name} +${f.added} −${f.removed}`;
}

/** The change calls of `messages` grouped by file. */
export function buildHistory(messages: readonly Msg[], results: ReadonlyMap<string, ToolResultMsg>, cwd?: string): ChangeHistory {
  const byPath = new Map<string, Change[]>();
  let version = 0;
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const b of m.content) {
      if (b.type !== "toolCall" || !CHANGE_TOOLS.has(b.name)) continue;
      const r = results.get(b.id);
      const status = r ? (r.isError ? "error" : "done") : "running";
      version += r ? 1 : 0;
      const args = isRec(b.arguments) ? b.arguments : {};
      const files = toDiff(b.name, args, { details: r?.details, text: r ? textOf(r.content) : undefined, isError: r?.isError });
      const path = str(args.path) ?? str(args.file_path) ?? (files?.length === 1 ? files[0]?.path : undefined);
      if (!path || path.includes("://")) continue;
      const key = pathKey(path, cwd);
      const list = byPath.get(key) ?? [];
      list.push({ callId: b.id, name: b.name, args, details: r?.details, result: r?.content, status, title: summary(b.name, files, status) });
      byPath.set(key, list);
    }
  }
  const byCall = new Map<string, readonly Change[]>();
  for (const list of byPath.values()) if (list.length > 1) for (const c of list) byCall.set(c.callId, list);
  return { byCall, version };
}
