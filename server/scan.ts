// Read-only scanner for ~/.omp/agent/sessions/*/*.jsonl. Never writes (omp owns the files).
import { readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import type { Project, SessionSummary, Transcript } from "../src/lib/protocol";

export const HOME = homedir();
export const SESSIONS_DIR = join(HOME, ".omp", "agent", "sessions");
const HEAD_BYTES = 64 * 1024;

import { isRec, type Rec } from "../src/lib/util";

function parseLines(text: string, dropLast: boolean): Rec[] {
  const lines = text.split("\n");
  if (dropLast) lines.pop(); // truncated by the byte window
  const out: Rec[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const v: unknown = JSON.parse(line);
      if (isRec(v)) out.push(v);
    } catch {
      // malformed line: omp itself skips these
    }
  }
  return out;
}

function firstUserText(entries: Rec[]): string | undefined {
  for (const e of entries) {
    if (e.type !== "message" || !isRec(e.message) || e.message.role !== "user") continue;
    const c = e.message.content;
    let text = "";
    if (typeof c === "string") text = c;
    else if (Array.isArray(c)) text = c.map((b) => (isRec(b) && b.type === "text" && typeof b.text === "string" ? b.text : "")).join(" ");
    text = text.replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 80);
  }
  return undefined;
}

type Header = { id: string; cwd: string; title: string; created: number; parent?: string };

function readHeader(entries: Rec[], st: Stats): Header | undefined {
  const header = entries.find((e) => e.type === "session");
  if (!header || typeof header.id !== "string" || typeof header.cwd !== "string") return undefined;
  const slot = entries.find((e) => e.type === "title");
  const slotTitle = slot && typeof slot.title === "string" ? slot.title.trim() : "";
  const headerTitle = typeof header.title === "string" ? header.title.trim() : "";
  const ts = typeof header.timestamp === "string" ? Date.parse(header.timestamp) : NaN;
  return {
    id: header.id,
    cwd: header.cwd,
    title: slotTitle || headerTitle || firstUserText(entries) || "Untitled",
    created: Number.isFinite(ts) ? ts : st.birthtimeMs,
    ...(typeof header.parentSession === "string" && header.parentSession ? { parent: header.parentSession } : {}),
  };
}

const cache = new Map<string, { mtimeMs: number; size: number; summary: SessionSummary | null }>();
const TAIL_BYTES = 256 * 1024;

/** Timestamp of the last conversation message. Unlike mtime it ignores renames and title-slot rewrites, which touch every
 *  file of a thread at once, so it is what "newest version" (the thread tip) is ranked by. */
async function lastActivity(path: string, size: number): Promise<number | undefined> {
  const text = await Bun.file(path).slice(Math.max(0, size - TAIL_BYTES), size).text();
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= (size > TAIL_BYTES ? 1 : 0); i--) {
    const l = lines[i];
    if (!l?.includes('"type":"message"')) continue;
    try {
      const e: unknown = JSON.parse(l);
      const ts = isRec(e) && typeof e.timestamp === "string" ? Date.parse(e.timestamp) : NaN;
      if (Number.isFinite(ts)) return ts;
    } catch {
      // a line still being written
    }
  }
  return undefined;
}

async function scanFile(path: string, st: Stats): Promise<SessionSummary | null> {
  const hit = cache.get(path);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.summary;
  let summary: SessionSummary | null = null;
  try {
    const text = await Bun.file(path).slice(0, HEAD_BYTES).text();
    const h = readHeader(parseLines(text, st.size > HEAD_BYTES), st);
    if (h) {
      const active = (await lastActivity(path, st.size)) ?? st.mtimeMs;
      summary = { path, id: h.id, cwd: h.cwd, title: h.title, created: h.created, modified: st.mtimeMs, active, size: st.size, ...(h.parent ? { parent: h.parent } : {}) };
    }
  } catch {
    // unreadable / vanished: skip
  }
  cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, summary });
  return summary;
}

/** Drop the cached summary of a file omp just rewrote. */
export function invalidate(path: string): void {
  cache.delete(path);
}

export async function listSessions(cwd?: string): Promise<SessionSummary[]> {
  const want = cwd ? normPath(cwd) : undefined;
  const jobs: Promise<SessionSummary | null>[] = [];
  let buckets: string[] = [];
  try {
    buckets = readdirSync(SESSIONS_DIR);
  } catch {
    return [];
  }
  for (const b of buckets) {
    let files: string[];
    try {
      files = readdirSync(join(SESSIONS_DIR, b));
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      const path = join(SESSIONS_DIR, b, f);
      try {
        jobs.push(scanFile(path, statSync(path)));
      } catch {
        // vanished
      }
    }
  }
  const all = (await Promise.all(jobs)).filter((s): s is SessionSummary => s !== null && (!want || normPath(s.cwd) === want));
  return all.sort((a, b) => b.modified - a.modified);
}

export async function listProjects(): Promise<Project[]> {
  const byCwd = new Map<string, Project>();
  for (const s of await listSessions()) {
    const key = normPath(s.cwd);
    const p = byCwd.get(key);
    if (p) {
      p.sessionCount++;
      p.modified = Math.max(p.modified, s.modified);
    } else {
      byCwd.set(key, { cwd: s.cwd, name: s.cwd.split(/[\\/]/).filter(Boolean).pop() ?? s.cwd, sessionCount: 1, modified: s.modified });
    }
  }
  return [...byCwd.values()].sort((a, b) => b.modified - a.modified);
}

/** Title of a session file, same rule as the sidebar. */
export async function sessionTitle(path: string): Promise<string | undefined> {
  try {
    return (await scanFile(path, statSync(path)))?.title;
  } catch {
    return undefined;
  }
}

export const fold = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

/** Absolute, separator-normalised, case-folded on Windows. For comparing paths only. */
export function normPath(p: string): string {
  return fold(resolve(p));
}

/** Resolve `p` to a real .jsonl file inside the sessions dir, or undefined. */
export function sessionPathInside(p: string): string | undefined {
  try {
    const real = realpathSync(resolve(p));
    const root = fold(realpathSync(SESSIONS_DIR)) + sep;
    return fold(real).startsWith(root) && real.endsWith(".jsonl") ? real : undefined;
  } catch {
    return undefined;
  }
}

export async function readTranscript(path: string): Promise<Transcript | undefined> {
  const text = await Bun.file(path).text();
  const entries = parseLines(text, false);
  const h = readHeader(entries, statSync(path));
  if (!h) return undefined;
  const byId = new Map<string, Rec>();
  let last: Rec | undefined;
  for (const e of entries) {
    if (e.type === "title" || e.type === "session" || typeof e.id !== "string") continue;
    byId.set(e.id, e);
    last = e; // no persisted leaf: leaf = last physical entry
  }
  const chain: Rec[] = [];
  const seen = new Set<Rec>();
  for (let cur = last; cur && !seen.has(cur); cur = typeof cur.parentId === "string" ? byId.get(cur.parentId) : undefined) {
    seen.add(cur);
    chain.push(cur);
  }
  const messages = chain.reverse().flatMap((e) => (e.type === "message" && isRec(e.message) ? [e.message] : []));
  return { id: h.id, cwd: h.cwd, title: h.title, messages };
}
