// Permanent delete and export (html/md/json) of library sessions, plus the pins file.
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { ExportFormat, SessionSummary } from "../src/lib/protocol";
import { heldSessions, omp } from "./cli";
import { addLink, forgetSession, HttpError } from "./folders";
import type { Hub } from "./rpc";
import { HOME, invalidate, listSessions, normPath, readTranscript } from "./scan";

import { isRec } from "../src/lib/util";

// ---- pins ----------------------------------------------------------------------------------------------------

// omp has no pin command; its pins live in a JSON array of session ids (docs/omp-sessions.md). omp writes it under a native
// cross-process lock that is not reachable from here, so this is write-temp-then-rename: a concurrent TUI /pin in the same
// few milliseconds could be lost.
const PINS_FILE = join(HOME, ".omp", "agent", "session-pins.json");

export function readPins(): Set<string> {
  try {
    const v: unknown = JSON.parse(readFileSync(PINS_FILE, "utf8"));
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function writePins(pins: Set<string>): void {
  const tmp = `${PINS_FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify([...pins], null, "\t"));
  renameSync(tmp, PINS_FILE);
}

export async function findSession(id: string): Promise<SessionSummary> {
  const s = (await listSessions()).find((x) => x.id === id);
  if (!s) throw new HttpError(404, "unknown session");
  return s;
}

// ---- delete --------------------------------------------------------------------------------------------------

/** Deletes this one file. `heir`: the thread's next newest file, which takes over its Anvil records and pin. */
export async function deleteSession(hub: Hub, id: string, heir?: string): Promise<void> {
  const s = await findSession(id);
  if (hub.list().some((l) => l.status !== "exited" && (l.sessionId === id || (l.sessionFile && normPath(l.sessionFile) === normPath(s.path))))) {
    throw new HttpError(409, "Session is open in a live Anvil chat; close it first");
  }
  if (s.parent) {
    // children that name the deleted file as parent keep the thread joined through its own parent (id, or the id in a path's file name)
    const up = /_([^_\\/]+)\.jsonl$/.exec(s.parent)?.[1] ?? s.parent;
    for (const c of await listSessions()) if (c.parent && (c.parent === id || normPath(c.parent) === normPath(s.path))) await addLink(c.id, up);
  }
  if ((await heldSessions([id])).has(id)) throw new HttpError(409, "Session is open in another omp process");
  // omp's own delete (file, sibling artifacts dir, EPERM-rewrite `.bak` leftovers) minus the lease claim, which has no public command
  try {
    rmSync(s.path);
    rmSync(s.path.slice(0, -".jsonl".length), { recursive: true, force: true });
    const base = `${basename(s.path)}.`;
    for (const f of readdirSync(dirname(s.path))) if (f.startsWith(base) && f.endsWith(".bak")) rmSync(join(dirname(s.path), f), { force: true });
  } finally {
    invalidate(s.path);
  }
  const pins = readPins();
  if (pins.delete(id)) {
    if (heir) pins.add(heir);
    writePins(pins);
  }
  await forgetSession(id, heir);
}

// ---- export --------------------------------------------------------------------------------------------------

const RESULT_MAX = 4096;

const fence = (body: string, lang = ""): string => {
  const run = Math.max(2, ...(body.match(/`+/g) ?? []).map((r) => r.length)) + 1;
  const f = "`".repeat(run);
  return `${f}${lang}\n${body}\n${f}`;
};

function blockText(c: unknown): string {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((b) => (isRec(b) && b.type === "text" && typeof b.text === "string" ? b.text : isRec(b) && b.type === "image" ? "[image]" : "")).filter(Boolean).join("\n");
}

function markdown(s: SessionSummary, messages: unknown[]): string {
  const out = [`# ${s.title}`, "", `cwd: \`${s.cwd}\` · created: ${new Date(s.created).toISOString()} · id: ${s.id}`];
  for (const m of messages) {
    if (!isRec(m)) continue;
    if (m.role === "user") out.push("", "## User", "", blockText(m.content));
    else if (m.role === "assistant") {
      out.push("", "## Assistant");
      const blocks = Array.isArray(m.content) ? m.content : typeof m.content === "string" ? [{ type: "text", text: m.content }] : [];
      for (const b of blocks) {
        if (!isRec(b)) continue;
        if (b.type === "text" && typeof b.text === "string") out.push("", b.text);
        else if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) out.push("", "<details>", "<summary>Thinking</summary>", "", b.thinking, "", "</details>");
        else if (b.type === "toolCall") out.push("", `**Tool call: ${String(b.name)}**`, "", fence(JSON.stringify(b.arguments ?? {}, null, 2), "json"));
      }
    } else if (m.role === "toolResult") {
      const t = blockText(m.content);
      const cut = t.length > RESULT_MAX ? `${t.slice(0, RESULT_MAX)}\n… (${t.length - RESULT_MAX} more characters truncated)` : t;
      out.push("", `**Tool result: ${String(m.toolName ?? "tool")}${m.isError === true ? " (error)" : ""}**`, "", fence(cut));
    }
  }
  return `${out.join("\n")}\n`;
}

const EXT: Record<ExportFormat, string> = { html: "html", md: "md", json: "json" };
const MIME: Record<ExportFormat, string> = { html: "text/html; charset=utf-8", md: "text/markdown; charset=utf-8", json: "application/json" };

export async function exportSession(id: string, format: string): Promise<Response> {
  if (!(format in EXT)) throw new HttpError(400, "format must be html, md or json");
  const f = format as ExportFormat;
  const s = await findSession(id);
  let body: string | Blob;
  if (f === "html") {
    const dir = mkdtempSync(join(tmpdir(), "anvil-export-"));
    try {
      const file = join(dir, "export.html");
      await omp(["--export", s.path, file]);
      body = new Blob([await Bun.file(file).arrayBuffer()]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    const t = await readTranscript(s.path);
    if (!t) throw new HttpError(404, "not a session file");
    body = f === "md" ? markdown(s, t.messages) : JSON.stringify({ title: s.title, id: s.id, cwd: s.cwd, created: new Date(s.created).toISOString(), messages: t.messages }, null, 2);
  }
  const name = s.title.replace(/[^\w .-]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "session";
  return new Response(body, { headers: { "content-type": MIME[f], "content-disposition": `attachment; filename="${name}.${EXT[f]}"` } });
}

