// Turns an omp edit/write/ast_edit tool call into displayable diff rows. Pure; no React.
// Formats seen in real sessions (~/.omp/agent/sessions):
//   edit  details.diff        " 4|ctx" / "-6|old" / "+6|new" lines, blank line = elided span, optional "@@ -a,b +c,d @@" lines
//   edit  details.perFileResults[]  the same shape per file (multi-file patch)
//   edit  details {diff:"", move}   rename only
//   write args {path, content}      no diff in details; the written content is shown as added lines
//   ast_edit result text            "-12:before" / "+12:after" lines under a "[path#TAG]" header (no real sample yet)
import { isRec, str } from "../lib/util";

export type DiffRow = { kind: "add" | "del" | "ctx"; n?: number; text: string } | { kind: "gap" };
export type FileDiff = { path?: string; move?: string; op?: string; rows: DiffRow[]; added: number; removed: number };
export type ToolOutcome = { details?: unknown; text?: string; isError?: boolean };

function file(rows: DiffRow[], meta: Pick<FileDiff, "path" | "move" | "op"> = {}): FileDiff {
  while (rows[0]?.kind === "gap") rows.shift();
  while (rows.at(-1)?.kind === "gap") rows.pop();
  let added = 0;
  let removed = 0;
  for (const r of rows) {
    if (r.kind === "add") added++;
    else if (r.kind === "del") removed++;
  }
  return { ...meta, rows, added, removed };
}

function push(rows: DiffRow[], r: DiffRow): void {
  if (r.kind !== "gap" || rows.at(-1)?.kind !== "gap") rows.push(r);
}

/** omp's numbered diff: " 4|text", "-6|old", "+6|new"; empty lines and "@@" headers mark skipped spans. */
function parseNumbered(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const raw of diff.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const m = /^([ +-])\s*(\d+)\|(.*)$/.exec(line);
    if (m) push(rows, { kind: m[1] === "+" ? "add" : m[1] === "-" ? "del" : "ctx", n: Number(m[2]), text: m[3] ?? "" });
    else if (line === "" || line.startsWith("@@")) push(rows, { kind: "gap" });
  }
  return rows;
}

/** One file entry of an edit result (`details` itself, or an item of `perFileResults`). */
function fromDetails(d: Record<string, unknown>, fallbackPath?: string): FileDiff | undefined {
  const diff = str(d.diff);
  if (diff === undefined) return undefined;
  const meta = { path: str(d.path) ?? fallbackPath, move: str(d.move), op: str(d.op) };
  const f = file(parseNumbered(diff), meta);
  return f.rows.length || f.move ? f : undefined;
}

/** Result details are huge (oldText/newText, snapshots); keep only what toDiff reads. */
export function diffDetails(raw: unknown): unknown {
  if (!isRec(raw)) return undefined;
  const pick = (d: Record<string, unknown>) => ({ diff: d.diff, path: d.path, move: d.move, op: d.op });
  if (Array.isArray(raw.perFileResults)) return { ...pick(raw), perFileResults: raw.perFileResults.filter(isRec).map(pick) };
  return typeof raw.diff === "string" ? pick(raw) : undefined;
}

/** Args-only fallback for edits whose result carries no diff (e.g. the call is still running). */
function simple(a: string, b: string): DiffRow[] {
  const x = a.split("\n");
  const y = b.split("\n");
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  return [...x.slice(s, x.length - e).map((text): DiffRow => ({ kind: "del", text })), ...y.slice(s, y.length - e).map((text): DiffRow => ({ kind: "add", text }))];
}

function fromPatch(input: string): FileDiff[] {
  const out: FileDiff[] = [];
  let cur: { rows: DiffRow[]; meta: Pick<FileDiff, "path" | "move" | "op"> } | undefined;
  const flush = () => cur && out.push(file(cur.rows, cur.meta));
  for (const line of input.split("\n")) {
    const hdr = /^\*\*\* (Update|Add|Delete) File: (.+)$/.exec(line);
    if (hdr) {
      flush();
      cur = { rows: [], meta: { path: hdr[2]?.trim(), op: hdr[1]?.toLowerCase() } };
    } else if (cur && line.startsWith("*** Move to: ")) cur.meta.move = line.slice(13).trim();
    else if (cur && line.startsWith("@@")) push(cur.rows, { kind: "gap" });
    else if (cur && !line.startsWith("***")) {
      const c = line[0];
      if (c === "+" || c === "-" || c === " ") push(cur.rows, { kind: c === "+" ? "add" : c === "-" ? "del" : "ctx", text: line.slice(1) });
    }
  }
  flush();
  return out;
}

function fromAstText(text: string): FileDiff[] {
  const out: FileDiff[] = [];
  let path: string | undefined;
  let rows: DiffRow[] = [];
  const flush = () => rows.length && out.push(file(rows, { path, op: "ast_edit" }));
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const m = /^([+-])(\d+)(?::\d+ |:| )(.*)$/.exec(line);
    if (m) rows.push({ kind: m[1] === "+" ? "add" : "del", n: Number(m[2]), text: m[3] ?? "" });
    else {
      const h = /^\[(.+?)(?:#[0-9A-Fa-f]+)?\]$/.exec(line) ?? /^#+\s+(.+?)(?:#[0-9A-Fa-f]{4})?(?:\s+\(\d+ replacements?\))?$/.exec(line);
      if (h) (flush(), (path = h[1]), (rows = []));
    }
  }
  flush();
  return out;
}

function fromWrite(args: Record<string, unknown>): FileDiff | undefined {
  const path = str(args.path) ?? str(args.file_path);
  const content = str(args.content);
  if (!path || content === undefined || path.includes("://")) return undefined;
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return file(lines.map((text, i): DiffRow => ({ kind: "add", n: i + 1, text: text.replace(/\r$/, "") })), { path, op: "write" });
}

/** Diff of one tool call, or undefined when none can be derived (caller falls back to the plain result). */
export function toDiff(toolName: string, args: unknown, result?: ToolOutcome): FileDiff[] | undefined {
  if (result?.isError) return undefined;
  const a = isRec(args) ? args : {};
  let files: FileDiff[] = [];
  switch (toolName) {
    case "edit": {
      const d = isRec(result?.details) ? result.details : undefined;
      const argPath = str(a.path) ?? str(a.file_path);
      if (d && Array.isArray(d.perFileResults)) files = d.perFileResults.filter(isRec).flatMap((r) => fromDetails(r) ?? []);
      else if (d) files = [d].flatMap((x) => fromDetails(x, argPath) ?? []);
      if (!files.length && !d) {
        const oldS = str(a.old_string);
        const newS = str(a.new_string);
        const input = str(a.input);
        if (oldS !== undefined && newS !== undefined) files = [file(simple(oldS, newS), { path: argPath, op: "update" })];
        else if (input?.startsWith("*** Begin Patch")) files = fromPatch(input);
      }
      break;
    }
    case "write":
      files = [fromWrite(a)].filter((x) => x !== undefined);
      break;
    case "ast_edit":
      files = result?.text ? fromAstText(result.text) : [];
      break;
  }
  return files.length ? files : undefined;
}
