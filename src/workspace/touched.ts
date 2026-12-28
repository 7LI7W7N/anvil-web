// Which files did this session's edit/write tool calls change? Derived from the transcript so the file panel can
// dot them and reload an open file when another edit lands.
import type { ToolRun } from "../lib/live";
import type { Msg } from "../chat/model";
import { isRec } from "../lib/util";

const TOUCHING: Record<string, true> = { edit: true, write: true, ast_edit: true };

/** `p` relative to `cwd` with forward slashes; undefined when it points outside `cwd` or is not a file path. */
function relToCwd(p: string, cwd: string): string | undefined {
  if (!p || p.includes("://")) return undefined;
  const norm = (s: string) => s.replace(/\\/g, "/").replace(/\/+$/, "");
  const path = norm(p);
  const root = norm(cwd);
  if (path.toLowerCase().startsWith(root.toLowerCase() + "/")) return path.slice(root.length + 1);
  return /^([a-z]:)?\//i.test(path) ? undefined : path.replace(/^\.\//, "");
}

/** Paths a tool call (args) and its result details (see workspace/diff `diffDetails`) mention. */
function pathsOf(args: unknown, details: unknown): string[] {
  const out: string[] = [];
  const add = (v: unknown) => typeof v === "string" && out.push(v);
  if (isRec(args)) {
    add(args.path);
    add(args.file_path);
    if (typeof args.input === "string") {
      for (const m of args.input.matchAll(/^\[(.+?)#[0-9A-Fa-f]+\]|^\*\*\* (?:Update|Add) File: (.+)$/gm)) add(m[1] ?? m[2]);
    }
  }
  if (isRec(details)) {
    add(details.path);
    add(details.move);
    if (Array.isArray(details.perFileResults)) for (const r of details.perFileResults) isRec(r) && add(r.path);
  }
  return out;
}

/** path (relative to cwd, as given by the tool) -> ids of successful edit/write calls that touched it. */
export function touchedFiles(messages: readonly Msg[], tools: Record<string, ToolRun>, cwd: string): Map<string, Set<string>> {
  const failed = new Set<string>();
  const details = new Map<string, unknown>();
  for (const m of messages) {
    if (m.role !== "toolResult") continue;
    if (m.isError) failed.add(m.toolCallId);
    details.set(m.toolCallId, m.details);
  }
  const out = new Map<string, Set<string>>();
  const note = (id: string, args: unknown) => {
    if (failed.has(id)) return;
    for (const p of pathsOf(args, details.get(id))) {
      const rel = relToCwd(p, cwd);
      if (rel) (out.get(rel) ?? out.set(rel, new Set()).get(rel)!).add(id);
    }
  };
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const b of m.content) if (b.type === "toolCall" && TOUCHING[b.name] && !b.live && details.has(b.id)) note(b.id, b.arguments);
  }
  for (const t of Object.values(tools)) if (TOUCHING[t.name] && t.status === "done") note(t.id, t.args);
  return out;
}
