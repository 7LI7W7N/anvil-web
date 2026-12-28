// Finds an edit in the file as it is now, so the File view can focus its lines. Pure.
import type { DiffRow } from "../../workspace/diff";

export type LineRange = { start: number; end: number };

type Hunk = { rows: DiffRow[] };

/** The diff split at its "gap" rows. */
function hunks(rows: readonly DiffRow[]): Hunk[] {
  const out: Hunk[] = [];
  let cur: DiffRow[] = [];
  for (const r of rows) {
    if (r.kind === "gap") {
      if (cur.length) out.push({ rows: cur });
      cur = [];
    } else cur.push(r);
  }
  if (cur.length) out.push({ rows: cur });
  return out;
}

/** Index where `seq` starts in `lines`: at `hint` if it matches there, else the first match from `from`, else the first match anywhere. */
function find(lines: readonly string[], seq: readonly string[], from: number, hint?: number): number {
  const at = (i: number) => i >= 0 && i + seq.length <= lines.length && seq.every((s, k) => lines[i + k] === s);
  if (hint !== undefined && at(hint)) return hint;
  for (let i = from; i + seq.length <= lines.length; i++) if (at(i)) return i;
  for (let i = 0; i < from && i + seq.length <= lines.length; i++) if (at(i)) return i;
  return -1;
}

const norm = (s: string) => s.replace(/\s+$/, "");

/**
 * Lines (1-based, inclusive) of `fileText` that an edit's diff produced: its added lines, or for a pure deletion the two lines
 * that now meet where the text was removed. Undefined when the file no longer holds the edit (it changed since).
 */
export function locateEdit(fileText: string, rows: readonly DiffRow[]): LineRange[] | undefined {
  const lines = fileText.split("\n").map(norm);
  const found: LineRange[] = [];
  let from = 0;
  for (const h of hunks(rows)) {
    // After-side of the hunk (context and added rows) with the position of each added run inside it.
    const after: string[] = [];
    const runs: { at: number; len: number }[] = [];
    let joint = -1; // where deleted text used to be
    let hint: number | undefined;
    let prev: DiffRow["kind"] | undefined;
    for (const r of h.rows) {
      if (r.kind === "gap") continue;
      if (r.kind === "del") {
        if (joint < 0) joint = after.length;
      } else {
        after.push(norm(r.text));
        if (r.kind === "add") {
          if (prev === "add") runs[runs.length - 1]!.len++;
          else runs.push({ at: after.length - 1, len: 1 });
          if (hint === undefined && r.n !== undefined) hint = r.n - 1 - (after.length - 1);
        }
      }
      prev = r.kind;
    }
    if (!after.length) continue;
    let base = find(lines, after, from, hint);
    if (base >= 0) {
      if (runs.length) for (const r of runs) found.push({ start: base + r.at + 1, end: base + r.at + r.len });
      else found.push({ start: Math.max(1, base + Math.max(joint, 1)), end: base + Math.min(Math.max(joint, 1) + 1, after.length) });
      from = base + after.length;
      continue;
    }
    // The context moved or changed: look for each added run on its own.
    if (!runs.length) return undefined;
    for (const r of runs) {
      const seq = after.slice(r.at, r.at + r.len);
      base = find(lines, seq, from, hint === undefined ? undefined : hint + r.at);
      if (base < 0) return undefined;
      found.push({ start: base + 1, end: base + r.len });
      from = base + r.len;
    }
  }
  return found.length ? found : undefined;
}

/** `[{start:3,end:5},{start:9,end:9}]` -> "3-5, 9". */
export const rangesToFocus = (ranges: readonly LineRange[]): string => ranges.map(r => (r.start === r.end ? String(r.start) : `${r.start}-${r.end}`)).join(", ");
