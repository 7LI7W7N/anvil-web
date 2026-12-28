// MCP endpoint (Streamable HTTP, JSON responses only) so omp agents can use Anvil as tools. No SDK: the subset omp needs is
// initialize, ping, tools/list and tools/call. Tools run through `call`, which is Anvil's own REST API in process.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BLOCK_MARKER } from "../src/calendar/lib";
import type { Library, LibrarySession, SearchHit, Transcript, UsageAccount } from "../src/lib/protocol";
import { errText, isRec, str } from "../src/lib/util";
import { writeAtomic } from "./files";
import type { McpCall, McpStatus } from "../src/mcp/types";
import type { Call, Tool } from "./mcp-tools";
import { pushAll } from "./push";
import { HOME } from "./scan";

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = "Anvil is the owner's local control panel for omp: chat sessions, calendar, coding-window plan, usage and meeting recordings. Use these tools to look up and update that state, and to start and drive chats.";
const SESSION_TEXT = 2000;
const MEETING_TEXT = 12000;

const TOKEN_FILE = () => process.env.ANVIL_MCP_TOKEN_FILE ?? join(HOME, ".omp", "agent", "anvil-web", "mcp-token");
let token: string | undefined;

/** Bearer token for /mcp, created on first use. */
export function mcpToken(): string {
  if (token) return token;
  const file = TOKEN_FILE();
  const have = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  if (have) return (token = have);
  token = randomBytes(32).toString("hex");
  mkdirSync(dirname(file), { recursive: true });
  writeAtomic(file, token);
  return token;
}

// ---- argument helpers --------------------------------------------------------------------------------------------

type Args = Record<string, unknown>;
const text = (a: Args, k: string): string | undefined => {
  const v = a[k];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new Error(`${k} must be a string`);
  return v;
};
const need = (a: Args, k: string): string => {
  const v = text(a, k);
  if (!v?.trim()) throw new Error(`${k} must be a non-empty string`);
  return v;
};
const count = (a: Args, k: string, max: number, def: number): number => {
  const v = a[k];
  if (v === undefined) return def;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new Error(`${k} must be a positive integer`);
  return Math.min(v, max);
};
const trim = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}... [trimmed, ${s.length - max} more chars]` : s);
const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());
const enc = encodeURIComponent;

/** Google asks the owner to approve calendar writes in Anvil: surface that instead of a result. */
const settle = (r: unknown): unknown =>
  isRec(r) && isRec(r.pending)
    ? { status: "pending_approval", prompt: str(r.pending.prompt), note: "The user must approve this in Anvil (Calendar view) before it takes effect." }
    : r;

const msgText = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (isRec(b) && b.type === "text" ? (str(b.text) ?? "") : "")).filter(Boolean).join("\n") : "";

async function messages(call: Call, path: string): Promise<{ t: Transcript; msgs: { role: string; text: string }[] }> {
  const t = (await call("GET", `/api/transcript?path=${enc(path)}`)) as Transcript;
  const msgs = t.messages.flatMap((m) => {
    if (!isRec(m) || (m.role !== "user" && m.role !== "assistant")) return [];
    const body = msgText(m.content).trim();
    return body ? [{ role: m.role, text: body }] : [];
  });
  return { t, msgs };
}

const find = (lib: Library, id: string): LibrarySession | undefined => lib.sessions.find((s) => s.id === id) ?? lib.sessions.find((s) => s.threadId === id && s.tip);

// ---- tools -------------------------------------------------------------------------------------------------------

const obj = (properties: Record<string, unknown>, required: string[] = []): Tool["inputSchema"] => ({ type: "object", properties, ...(required.length && { required }), additionalProperties: false });

function tools(call: Call): Tool[] {
  const row = (s: LibrarySession, folders: Map<string, string>) => ({ id: s.id, title: s.title, cwd: s.cwd, folder: (s.folderId && folders.get(s.folderId)) || null, tags: s.tags, modified: iso(s.modified) });

  return [
    {
      name: "search_sessions",
      description: "Find omp chat sessions. With `query`, searches titles, message text, cwd and tags; without it, lists the most recent sessions. Returns id, title, cwd, folder, tags, modified.",
      inputSchema: obj({ query: { type: "string", description: "Search text" }, limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 10" } }),
      readOnly: true,
      async run(a) {
        const q = text(a, "query")?.trim();
        const limit = count(a, "limit", 50, 10);
        const lib = (await call("GET", "/api/library")) as Library;
        const f = new Map(lib.folders.map((x) => [x.id, x.name]));
        if (!q) return lib.sessions.filter((s) => s.tip && !s.archived).slice(0, limit).map((s) => row(s, f));
        const hits = (await call("GET", `/api/search?q=${enc(q)}`)) as SearchHit[];
        const seen = new Set<string>();
        const out: unknown[] = [];
        for (const h of hits) {
          const s = find(lib, h.id);
          if (!s || seen.has(s.threadId)) continue;
          seen.add(s.threadId);
          out.push({ ...row(s, f), match: h.field, snippet: trim(h.snippet, 200) });
          if (out.length >= limit) break;
        }
        return out;
      },
    },
    {
      name: "read_session",
      description: "Read the last messages of a saved session (user and assistant text only, each trimmed to 2000 chars). Get ids from search_sessions.",
      inputSchema: obj({ id: { type: "string" }, last: { type: "integer", minimum: 1, maximum: 50, description: "Default 10" } }, ["id"]),
      readOnly: true,
      async run(a) {
        const id = need(a, "id");
        const s = find((await call("GET", "/api/library")) as Library, id);
        if (!s) throw new Error(`no session ${id}`);
        const { t, msgs } = await messages(call, s.path);
        return { id: s.id, title: t.title, cwd: t.cwd, total: msgs.length, messages: msgs.slice(-count(a, "last", 50, 10)).map((m) => ({ role: m.role, text: trim(m.text, SESSION_TEXT) })) };
      },
    },
    {
      name: "list_live",
      description: "List chats currently running in Anvil: key, title, cwd, status (starting, idle, running, exited).",
      inputSchema: obj({}),
      readOnly: true,
      async run() {
        const live = (await call("GET", "/api/live")) as { key: string; title: string; cwd: string; status: string }[];
        return live.map(({ key, title, cwd, status }) => ({ key, title, cwd, status }));
      },
    },
    {
      name: "update_session",
      description: "Change a session's title, tags (replaces the whole list) or folder (folder name or id; empty string removes it from its folder). At least one field. Never deletes.",
      inputSchema: obj({ id: { type: "string" }, title: { type: "string" }, tags: { type: "array", items: { type: "string" } }, folder: { type: "string" } }, ["id"]),
      async run(a) {
        const id = need(a, "id");
        const title = text(a, "title");
        const folder = text(a, "folder");
        const tags = a.tags;
        if (tags !== undefined && (!Array.isArray(tags) || !tags.every((t) => typeof t === "string"))) throw new Error("tags must be an array of strings");
        if (title === undefined && folder === undefined && tags === undefined) throw new Error("give at least one of title, tags, folder");
        const lib = (await call("GET", "/api/library")) as Library;
        const s = find(lib, id);
        if (!s) throw new Error(`no session ${id}`);
        const base = `/api/sessions/${enc(s.id)}`;
        let folderId: string | null | undefined;
        if (folder !== undefined) {
          folderId = folder === "" ? null : lib.folders.find((f) => f.id === folder || f.name.toLowerCase() === folder.toLowerCase())?.id;
          if (folderId === undefined) throw new Error(`no folder "${folder}"; known: ${lib.folders.map((f) => f.name).join(", ") || "none"}`);
        }
        if (title !== undefined) await call("PUT", `${base}/title`, { title });
        if (tags !== undefined) await call("PUT", `${base}/tags`, { tags });
        if (folderId !== undefined) await call("PUT", `${base}/folder`, { folderId });
        return { ok: true };
      },
    },
    {
      name: "list_events",
      description: "Google Calendar events from today for the next N days (default 3). Returns id, title, start, end, meet link, guests, isCodingBlock (Anvil's own coding-window placeholder).",
      inputSchema: obj({ days: { type: "integer", minimum: 1, maximum: 14, description: "Default 3" } }),
      readOnly: true,
      async run(a) {
        const r = (await call("GET", `/api/calendar?days=${Math.min(count(a, "days", 14, 3), 14)}`)) as { state: string; message?: string; events: { id: string; title: string; start: string; end: string; meet?: string; guests: number; description?: string }[] };
        if (r.state !== "ok") throw new Error(`calendar ${r.state}${r.message ? `: ${r.message}` : ""}`);
        return r.events.map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, meet: e.meet ?? null, guests: e.guests, isCodingBlock: !!e.description?.includes(BLOCK_MARKER) }));
      },
    },
    {
      name: "create_event",
      description: "Create a calendar event without notifying anyone. start and end are local times 'YYYY-MM-DDTHH:mm'. Google may need the user's approval in Anvil; the result then says so.",
      inputSchema: obj({ title: { type: "string" }, start: { type: "string", description: "2026-12-03T14:30" }, end: { type: "string" }, meet: { type: "boolean", description: "Add a Google Meet link" } }, ["title", "start", "end"]),
      async run(a) {
        const meet = a.meet;
        if (meet !== undefined && typeof meet !== "boolean") throw new Error("meet must be a boolean");
        return settle(await call("POST", "/api/calendar/events", { title: need(a, "title"), start: need(a, "start"), end: need(a, "end"), meet }));
      },
    },
    {
      name: "move_event",
      description: "Reschedule an event by id (from list_events) to new local times 'YYYY-MM-DDTHH:mm'. Attendees are not notified. Google may need the user's approval in Anvil.",
      inputSchema: obj({ id: { type: "string" }, start: { type: "string" }, end: { type: "string" } }, ["id", "start", "end"]),
      async run(a) {
        return settle(await call("PATCH", `/api/calendar/events/${enc(need(a, "id"))}`, { start: need(a, "start"), end: need(a, "end"), notify: false }));
      },
    },
    {
      name: "coding_plan",
      description: "Anvil's coding-window plan: hours budget left today, accounts usable now, when one refills, weekly capacity about to expire, and the next suggested coding blocks.",
      inputSchema: obj({}),
      readOnly: true,
      async run() {
        const r = (await call("GET", "/api/coding")) as { plan: { budgetHours: number; usableNow: string[]; resumeAt: number | null; expiring: { email: string; resetsAt: number; leftPct: number; hours: number }[]; blocks: { email: string; start: number; end: number; model: string; kind: string; title: string }[] } | null; calendar: string; message?: string };
        if (!r.plan) return { plan: null, calendar: r.calendar, message: r.message };
        const { budgetHours, usableNow, resumeAt, expiring, blocks } = r.plan;
        return { budgetHours, usableNow, resumeAt: iso(resumeAt), expiring: expiring.map((e) => ({ ...e, resetsAt: iso(e.resetsAt) })), next: blocks.map((b) => ({ ...b, start: iso(b.start), end: iso(b.end) })) };
      },
    },
    {
      name: "usage",
      description: "Claude usage per account: email, 5-hour and weekly used %, when each resets, and the weekly % left unused at last week's reset.",
      inputSchema: obj({}),
      readOnly: true,
      async run() {
        const u = (await call("GET", "/api/usage")) as { accounts: UsageAccount[] };
        const waste = await call("GET", "/api/coding").then((r) => (isRec(r) && isRec(r.plan) && isRec(r.plan.waste) ? r.plan.waste : {}), () => ({}) as Record<string, unknown>);
        return u.accounts.map((acc) => {
          const five = acc.windows.find((w) => w.id === "5h");
          const week = acc.windows.find((w) => w.id === "7d");
          return { email: acc.email, fiveHourUsedPct: five?.usedPct ?? null, fiveHourResets: iso(five?.resetsAt), weeklyUsedPct: week?.usedPct ?? null, weeklyResets: iso(week?.resetsAt), lastWeekUnusedPct: waste[acc.email] ?? null };
        });
      },
    },
    {
      name: "list_meetings",
      description: "Recorded meetings, newest first: id, title, started, duration (seconds), status.",
      inputSchema: obj({ limit: { type: "integer", minimum: 1, maximum: 30, description: "Default 10" } }),
      readOnly: true,
      async run(a) {
        const ms = (await call("GET", "/api/meetings")) as { id: string; title: string; started: string; duration: number; status: string }[];
        return ms.slice(0, count(a, "limit", 30, 10)).map(({ id, title, started, duration, status }) => ({ id, title, started, duration, status }));
      },
    },
    {
      name: "read_meeting",
      description: `Read one meeting: its AI summary (default) or the speaker-labelled transcript (trimmed to ${MEETING_TEXT} chars).`,
      inputSchema: obj({ id: { type: "string" }, part: { type: "string", enum: ["summary", "transcript"], description: "Default summary" } }, ["id"]),
      readOnly: true,
      async run(a) {
        const id = need(a, "id");
        const part = text(a, "part") ?? "summary";
        if (part !== "summary" && part !== "transcript") throw new Error("part must be summary or transcript");
        const d = (await call("GET", `/api/meetings/${enc(id)}`)) as { meta: { title: string; started: string; duration: number; status: string; summary?: string; sessionFile?: string }; transcript: string };
        const head = { id, title: d.meta.title, started: d.meta.started, duration: d.meta.duration, status: d.meta.status };
        if (part === "transcript") return { ...head, transcript: trim(d.transcript, MEETING_TEXT) };
        if (!d.meta.sessionFile) return { ...head, summary: null, note: `no summary (state: ${d.meta.summary ?? "none"})` };
        const last = (await messages(call, d.meta.sessionFile)).msgs.findLast((m) => m.role === "assistant");
        return { ...head, summary: last ? trim(last.text, MEETING_TEXT) : null, ...(!last && { note: `summary not written yet (state: ${d.meta.summary ?? "none"})` }) };
      },
    },
    {
      name: "push",
      description: "Send a push notification to the owner's phone. Returns how many devices were reached.",
      inputSchema: obj({ title: { type: "string", maxLength: 80 }, body: { type: "string", maxLength: 300 } }, ["title", "body"]),
      async run(a) {
        const title = need(a, "title");
        const body = need(a, "body");
        if (title.length > 80 || body.length > 300) throw new Error("title max 80 chars, body max 300");
        return { devices: await pushAll({ title, body, tag: `mcp-${Date.now()}`, kind: "done", open: { view: "home" } }) };
      },
    },
  ];
}

// ---- JSON-RPC ----------------------------------------------------------------------------------------------------

type Id = string | number | null;
const fail = (id: Id, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
const ok = (id: Id, result: unknown) => ({ jsonrpc: "2.0", id, result });

async function handle(m: unknown, list: Tool[]): Promise<object | undefined> {
  if (!isRec(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(null, -32600, "invalid request");
  if (!("id" in m)) return undefined; // notification (notifications/initialized, ...): no reply
  const id = m.id as Id;
  const p = isRec(m.params) ? m.params : {};
  switch (m.method) {
    case "initialize": {
      const asked = str(p.protocolVersion);
      return ok(id, { protocolVersion: asked && VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "anvil", version: "1" }, instructions: INSTRUCTIONS });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: list.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !!t.readOnly } })) });
    case "tools/call": {
      const tool = list.find((t) => t.name === p.name);
      if (!tool) return fail(id, -32602, `unknown tool ${String(p.name)}`);
      if (p.arguments !== undefined && !isRec(p.arguments)) return fail(id, -32602, "arguments must be an object");
      const args = isRec(p.arguments) ? p.arguments : {};
      const missing = (tool.inputSchema.required ?? []).filter((k) => args[k] === undefined);
      if (missing.length) return fail(id, -32602, `missing required: ${missing.join(", ")}`);
      try {
        const result = await tool.run(args);
        return ok(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) ?? "null" }], ...(isRec(result) && { structuredContent: result }) });
      } catch (e) {
        return ok(id, { content: [{ type: "text", text: errText(e) }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `method not found: ${m.method}`);
  }
}

/** `secret` is a test seam; production uses the on-disk token. */
export async function mcpRoute(req: Request, call: Call, extra: Tool[], secret: string = mcpToken()): Promise<Response> {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405, headers: { allow: "POST" } });
  if (req.headers.has("origin")) return new Response("forbidden", { status: 403 });
  const given = Buffer.from(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "");
  const want = Buffer.from(secret);
  if (!req.headers.get("authorization")?.startsWith("Bearer ") || given.length !== want.length || !timingSafeEqual(given, want)) return new Response("unauthorized", { status: 401, headers: { "www-authenticate": "Bearer" } });
  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return Response.json(fail(null, -32700, "parse error"));
  }
  const list = [...tools(call), ...extra];
  const msgs: unknown[] = Array.isArray(body) ? body : [body];
  const batch = Array.isArray(body);
  if (batch && !msgs.length) return Response.json(fail(null, -32600, "empty batch"));
  const out = (await Promise.all(msgs.map((m) => logged(m, list)))).filter((r): r is object => r !== undefined);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(batch ? out : out[0]);
}

// ponytail: memory only, lost on restart.
const calls: McpCall[] = [];
let lastClient: McpStatus["lastClient"] = null;

async function logged(m: unknown, list: Tool[]): Promise<object | undefined> {
  const t = performance.now();
  const r = await handle(m, list);
  if (!r || !isRec(m) || typeof m.method !== "string") return r;
  const p = isRec(m.params) ? m.params : {};
  if (m.method === "initialize" && isRec(p.clientInfo) && str(p.clientInfo.name)) lastClient = { name: str(p.clientInfo.name)!, at: Date.now() };
  const e = "error" in r && isRec(r.error) ? str(r.error.message) : undefined;
  const res = "result" in r && isRec(r.result) ? r.result : {};
  const failed = !!e || res.isError === true;
  const msg = e ?? (res.isError === true && Array.isArray(res.content) && isRec(res.content[0]) ? str(res.content[0].text) : undefined);
  const isCall = m.method === "tools/call";
  calls.unshift({
    at: Date.now(),
    method: m.method,
    ...(isCall && { tool: str(p.name), args: (JSON.stringify(p.arguments, (_k, v) => (typeof v === "string" ? v.slice(0, 80) : v)) ?? "").slice(0, 200) }),
    ok: !failed,
    ms: Math.round(performance.now() - t),
    ...(msg && { error: msg.slice(0, 200) }),
    ...(lastClient && { client: lastClient.name }),
  });
  calls.length = Math.min(calls.length, 200);
  return r;
}

function registered(url: string): boolean {
  try {
    const c: unknown = JSON.parse(readFileSync(join(HOME, ".omp", "agent", "mcp.json"), "utf8"));
    return isRec(c) && isRec(c.mcpServers) && isRec(c.mcpServers.anvil) && c.mcpServers.anvil.url === url;
  } catch {
    return false;
  }
}

/** `local` = request came in on the loopback listener; only then is the token handed out. */
export function mcpStatus(call: Call, extra: Tool[], local: boolean): McpStatus {
  const url = `http://127.0.0.1:${process.env.PORT ?? 4141}/mcp`;
  const config = () => ({ mcpServers: { anvil: { type: "http", url, headers: { Authorization: `Bearer ${mcpToken()}` } } } });
  return {
    url,
    registered: registered(url),
    lastClient,
    tools: [...tools(call), ...extra].map((t) => ({ name: t.name, description: t.description, readOnly: !!t.readOnly })),
    calls: [...calls],
    config: local ? JSON.stringify(config(), null, 2) : null,
  };
}
