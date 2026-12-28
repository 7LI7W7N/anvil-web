// Google Calendar through the official Workspace CLI (gwscli), the way server/github.ts uses `gh`. Anvil holds no OAuth
// code and no tokens, and events stay in memory: only the reminder lead time is written to disk.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { at, BLOCK_MARKER, hm, localIso } from "../src/calendar/lib";
import { LEADS, type Attendee, type CalList, type CalState, type Pending, type Rsvp, type Slim, type WriteResult } from "../src/calendar/types";
import { isRec, readJson, str, type Rec } from "../src/lib/util";
import { writeAtomic } from "./files";
import { pushAll, type PushMsg } from "./push";
import { HOME } from "./scan";

const bin = () => process.env.ANVIL_GWSCLI ?? join(homedir(), "bin", "gwscli.exe");
const SETTINGS = process.env.ANVIL_CALENDAR_FILE ?? join(HOME, ".omp", "agent", "anvil-web", "calendar.json");
const TIMEOUT = 30_000;
const HITL_MS = 120_000;
const TTL = 2 * 60_000;
const FRESH_GAP = 15_000;
const MIN_DAYS = 14;
const SILENT = new Set(["OUT_OF_OFFICE", "WORKING_LOCATION", "FOCUS_TIME"]);

// ---- slimming ---------------------------------------------------------------------------------------------------

const https = (v: unknown) => (typeof v === "string" && v.startsWith("https://") ? v : undefined);

/** Event description (Google stores HTML) as plain text for display and prompts. */
export function plain(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 2000);
}

function when(v: unknown): string | undefined {
  if (!isRec(v)) return undefined;
  const dt = str(v.dateTime);
  if (!dt) return str(v.date);
  if (/(Z|[+-]\d\d:?\d\d)$/i.test(dt)) return dt;
  const d = new Date(dt);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

const RSVP = new Set(["accepted", "tentative", "declined", "needsAction"]);

/** One gwscli Event as the client sees it; undefined for cancelled or unreadable events. */
export function slim(raw: unknown): Slim | undefined {
  if (!isRec(raw)) return undefined;
  const id = str(raw.id);
  const start = when(raw.start);
  const end = when(raw.end);
  if (!id || !start || !end || raw.status === "cancelled") return undefined;
  const all = (Array.isArray(raw.attendees) ? raw.attendees : []).filter((a): a is Rec => isRec(a) && a.resource !== true && typeof a.email === "string");
  const attendees = all.slice(0, 50).map<Attendee>((a) => ({
    name: str(a.displayName) || (a.email as string),
    email: a.email as string,
    response: RSVP.has(a.responseStatus as string) ? (a.responseStatus as Rsvp) : "needsAction",
    self: a.self === true,
    organizer: a.organizer === true,
  }));
  const me = all.find((a) => a.self === true);
  const org = isRec(raw.organizer) ? raw.organizer : undefined;
  const conf = isRec(raw.conferenceData) && isRec(raw.conferenceData.videoEntryPoint) ? raw.conferenceData.videoEntryPoint.uri : raw.conferenceUrl;
  const description = typeof raw.description === "string" ? plain(raw.description) : "";
  return {
    id,
    title: str(raw.summary)?.trim() || "(no title)",
    start,
    end,
    allDay: isRec(raw.start) && typeof raw.start.date === "string",
    ...(str(raw.location) && { location: str(raw.location) }),
    ...(https(conf) && { meet: https(conf) }),
    ...(https(raw.htmlLink) && { htmlLink: https(raw.htmlLink) }),
    attendees,
    guests: all.filter((a) => a.self !== true).length,
    ...(me && { selfResponse: RSVP.has(me.responseStatus as string) ? (me.responseStatus as Rsvp) : "needsAction" }),
    canRsvp: !!me && org?.self !== true && me.organizer !== true,
    ...(org && (str(org.displayName) || str(org.email)) && { organizer: str(org.displayName) || str(org.email) }),
    eventType: str(raw.eventType) ?? "DEFAULT",
    ...(description && { description }),
    recurring: typeof raw.recurringEventId === "string",
  };
}

// ---- reminders and meeting matching (pure) ----------------------------------------------------------------------

export { BLOCK_MARKER };
/** Timed, undeclined events that begin within `lead` minutes and have not been announced yet. Marks what it returns. */
export function dueReminders(events: Slim[], now: number, lead: number, sent: Map<string, number>): Slim[] {
  for (const [k, start] of sent) if (start < now) sent.delete(k);
  if (lead <= 0) return [];
  const due = events.filter((e) => {
    if (e.allDay || e.selfResponse === "declined" || SILENT.has(e.eventType) || e.description?.includes(BLOCK_MARKER) || sent.has(`${e.id}|${e.start}`)) return false;
    const start = at(e.start).getTime();
    return start - lead * 60_000 <= now && now < start;
  });
  for (const e of due) sent.set(`${e.id}|${e.start}`, at(e.start).getTime());
  return due;
}

const MEET_CODE = /[a-z]{3}-[a-z]{4}-[a-z]{3}/;

/** The event a recording belongs to: running now (or starting within 10 min), preferring the one whose Meet code is in the window title. */
export function matchEvent(events: Slim[], now: number, title?: string): Slim | undefined {
  const code = title ? MEET_CODE.exec(title)?.[0] : undefined;
  const live = events.filter((e) => !e.allDay && e.selfResponse !== "declined" && !SILENT.has(e.eventType) && !e.description?.includes(BLOCK_MARKER) && at(e.start).getTime() - 600_000 <= now && now <= at(e.end).getTime());
  return (code && live.find((e) => e.meet?.includes(code))) || live.sort((a, b) => Math.abs(at(a.start).getTime() - now) - Math.abs(at(b.start).getTime() - now))[0];
}

/** From the in-memory cache only: a recording start never waits on gwscli. */
export const eventNow = (now: number, title?: string): Slim | undefined => (cache ? matchEvent(cache.events, now, title) : undefined);

// ---- gwscli ----------------------------------------------------------------------------------------------------

export type Run = { out: string; err: string; code: number };
type Live = { p: Bun.Subprocess<"pipe", "pipe", "pipe">; done: Promise<Run>; ask: Promise<string>; arm: () => void; disarm: () => void };

/** The question gwscli asks on stderr before a sensitive write, minus its note to agents; undefined when stderr holds no prompt. */
export function approvalPrompt(err: string): string | undefined {
  const i = err.indexOf("approval_choice");
  if (i < 0) return undefined;
  const text = err.slice(0, i).replace(/SYSTEM INSTRUCTION FOR AGENTS:[\s\S]*$/, "").replaceAll("**", "").trim();
  return text || "gwscli needs your approval.";
}

function kill(p: Bun.Subprocess): void {
  if (p.exitCode !== null) return;
  if (process.platform !== "win32" || Bun.spawnSync(["taskkill", "/PID", String(p.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" }).exitCode !== 0) p.kill();
}

/** stdin stays piped for the approval answer. The 30 s limit is `arm`ed per phase: it pauses while a person decides. */
function launch(args: string[]): Live {
  const p = Bun.spawn([bin(), ...args], { stdout: "pipe", stderr: "pipe", stdin: "pipe", windowsHide: true });
  const ask = Promise.withResolvers<string>();
  let err = "";
  let timedOut = false;
  let timer: Timer | undefined;
  const disarm = () => clearTimeout(timer);
  const arm = () => {
    disarm();
    timer = setTimeout(() => ((timedOut = true), kill(p)), TIMEOUT);
  };
  arm();
  const done = (async (): Promise<Run> => {
    const dec = new TextDecoder();
    const watch = (async () => {
      for await (const c of p.stderr) {
        err += dec.decode(c, { stream: true });
        const q = approvalPrompt(err);
        if (q) ask.resolve(q);
      }
    })();
    const [out] = await Promise.all([new Response(p.stdout).text(), watch, p.exited]);
    disarm();
    return timedOut ? { out, err: `gwscli timed out after ${TIMEOUT / 1000} s`, code: 124 } : { out, err, code: p.exitCode ?? 1 };
  })();
  return { p, done, ask: ask.promise, arm, disarm };
}

const answerWith = (p: Bun.Subprocess<"pipe", "pipe", "pipe">, choice: string) => {
  try {
    p.stdin.write(`${choice}\n`);
    void p.stdin.flush();
    void p.stdin.end();
  } catch {
    // process already gone; its exit settles the run
  }
};

const waiting = new Map<string, { c: Live; expire: Timer }>();

export type Outcome = { run: Run } | { pending: Pending };

/** Runs gwscli. A writer's approval prompt parks the process (never answered by Anvil) until `answer` or two minutes pass. */
export async function exec(args: string[], writes: boolean): Promise<Outcome> {
  const c = launch(args);
  const r = await Promise.race([c.done.then((run) => ({ run })), c.ask.then((prompt) => ({ prompt }))]);
  if ("run" in r) return r;
  c.disarm();
  if (!writes) {
    answerWith(c.p, "DENY_ONCE");
    c.arm();
    return { run: await c.done };
  }
  const id = crypto.randomUUID();
  waiting.set(id, { c, expire: setTimeout(() => void answer(id, "DENY_ONCE"), HITL_MS) });
  return { pending: { id, prompt: r.prompt } };
}

export async function answer(id: string, choice: "ALLOW_ONCE" | "DENY_ONCE"): Promise<Run | undefined> {
  const w = waiting.get(id);
  if (!w) return undefined;
  waiting.delete(id);
  clearTimeout(w.expire);
  answerWith(w.c.p, choice);
  w.c.arm();
  return w.c.done;
}

const SIGNED_OUT = /no valid cached token|gwscli auth login/i;

export class CalError extends Error {
  constructor(
    readonly state: CalState,
    message: string,
  ) {
    super(message);
  }
}

export function checked(r: Run): string {
  if (r.code === 0) return r.out;
  const msg = (r.err || r.out).trim().split("\n").at(-1) || `gwscli exited ${r.code}`;
  throw new CalError(SIGNED_OUT.test(r.err + r.out) ? "signed-out" : "error", msg);
}

// ---- reading ---------------------------------------------------------------------------------------------------

export type Cache = { at: number; days: number; state: CalState; message?: string; events: Slim[] };
let cache: Cache | undefined;
let inflight: Promise<Cache> | undefined;
let lastFresh = 0;

async function load(days: number): Promise<Cache> {
  const base = { at: Date.now(), days };
  if (!existsSync(bin())) return { ...base, state: "missing", message: `gwscli not found at ${bin()}`, events: [] };
  // ponytail: assumes this PC's time zone is the calendar's; gwscli resolves zone-less times in the calendar's zone.
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const events: Slim[] = [];
  try {
    let token: string | undefined;
    for (let page = 0; page < 10; page++) {
      const args = ["calendar", "list_events", "--startTime", localIso(from), "--endTime", localIso(to), "--orderBy", "startTime", "--pageSize", "250"];
      if (token) args.push("--pageToken", token);
      const out = await exec(args, false);
      if ("pending" in out) throw new CalError("error", "gwscli asked for approval to read events");
      const j: unknown = JSON.parse(checked(out.run));
      for (const e of isRec(j) && Array.isArray(j.events) ? j.events : []) {
        const s = slim(e);
        if (s) events.push(s);
      }
      token = isRec(j) ? str(j.nextPageToken) : undefined;
      if (!token) break;
    }
  } catch (e) {
    const state = e instanceof CalError ? e.state : "error";
    return { ...base, state, message: e instanceof Error ? e.message : String(e), events: [] };
  }
  return { ...base, state: "ok", events: events.sort((a, b) => at(a.start).getTime() - at(b.start).getTime()) };
}

/** Bumped by every write: a load that started before it must not fill the cache with pre-write events. */
let epoch = 0;

/** Drops the cached list after a write. */
export function forget(): void {
  epoch++;
  cache = undefined;
  inflight = undefined;
}

/** Cached list; one shared load at a time. `maxAge` 0 forces a reload. */
export function events(days: number, maxAge = TTL): Promise<Cache> {
  if (cache && cache.days >= days && Date.now() - cache.at < maxAge) return Promise.resolve(cache);
  if (inflight) return inflight;
  const gen = epoch;
  const p: Promise<Cache> = load(Math.max(days, MIN_DAYS))
    .then((c) => (gen === epoch ? (cache = c) : c))
    .finally(() => {
      if (inflight === p) inflight = undefined;
    });
  return (inflight = p);
}

// ---- settings ---------------------------------------------------------------------------------------------------

let lead: number = (() => {
  try {
    const v: unknown = JSON.parse(readFileSync(SETTINGS, "utf8"));
    if (isRec(v) && LEADS.includes(v.lead as never)) return v.lead as number;
  } catch {
    // no file yet: default
  }
  return 5;
})();

// ---- reminder timer ---------------------------------------------------------------------------------------------

const sent = new Map<string, number>();

/** One pass: refresh the list when older than 5 min (the Meetings recorder reads it too), then announce what is due. */
export async function tick(now = Date.now(), send: (m: PushMsg) => unknown = pushAll): Promise<void> {
  const c = await events(MIN_DAYS, 5 * 60_000);
  for (const e of dueReminders(c.events, now, lead, sent)) {
    const mins = Math.max(1, Math.round((at(e.start).getTime() - now) / 60_000));
    send({ title: `In ${mins} min`, body: `${hm(at(e.start))} ${e.title}`, tag: `cal-${e.id}`, kind: "calendar", open: { view: "calendar", ...(e.meet && { meet: e.meet }) } });
  }
}

export function startCalendar(): void {
  setInterval(() => void tick().catch((e: unknown) => console.error("calendar tick failed:", e)), 60_000).unref();
}

// ---- routes -----------------------------------------------------------------------------------------------------

const LOCAL = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/;
const ID = /^[A-Za-z0-9][\w-]{0,199}$/;
const bad = (msg: string, status = 400) => new Response(msg, { status });
const sec = (s: string) => (s.length === 16 ? `${s}:00` : s);
const level = (b: Rec) => (b.notify ? "ALL" : "NONE");
const notify = (b: Rec) => typeof b.notify === "boolean";

/** Descriptions go to Google as HTML: escape and keep line breaks. */
const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");

/** `{start, end}` as local `YYYY-MM-DDTHH:mm:ss` with end after start, or an error message. */
function span(b: Rec): { start: string; end: string } | string {
  const [s, e] = [b.start, b.end];
  if (typeof s !== "string" || typeof e !== "string" || !LOCAL.test(s) || !LOCAL.test(e) || Number.isNaN(Date.parse(s)) || Number.isNaN(Date.parse(e))) return "start and end must be local times like 2026-12-01T14:30";
  return sec(e) > sec(s) ? { start: sec(s), end: sec(e) } : "end must be after start";
}

async function finish(o: Outcome): Promise<Response> {
  if ("pending" in o) return Response.json({ pending: o.pending } satisfies WriteResult);
  const out = checked(o.run);
  forget();
  let event: Slim | undefined;
  try {
    const j: unknown = JSON.parse(out);
    event = slim(isRec(j) && isRec(j.event) ? j.event : j);
  } catch {
    // some commands print nothing useful; the write still succeeded
  }
  return Response.json({ ok: true, ...(event && { event }) } satisfies WriteResult);
}

async function write(req: Request, p: string): Promise<Response> {
  const m = req.method;
  const pend = /^\/api\/calendar\/pending\/([\w-]+)$/.exec(p);
  const ev = /^\/api\/calendar\/events(?:\/([^/]+))?(\/rsvp)?$/.exec(p);
  const b = await readJson(req);
  if (pend && m === "POST") {
    if (b.choice !== "ALLOW_ONCE" && b.choice !== "DENY_ONCE") return bad("choice must be ALLOW_ONCE or DENY_ONCE");
    const run = await answer(pend[1] as string, b.choice);
    return run ? finish({ run }) : bad("that approval expired; ask again", 404);
  }
  if (!ev) return bad("not found", 404);
  const id = ev[1] ? decodeURIComponent(ev[1]) : undefined;
  if (id && !ID.test(id)) return bad("bad event id");
  if (!id && m === "POST") {
    const title = typeof b.title === "string" ? b.title.trim() : "";
    const t = span(b);
    if (!title || title.length > 200) return bad("title must be 1 to 200 characters");
    if (typeof t === "string") return bad(t);
    if (b.description !== undefined && (typeof b.description !== "string" || b.description.length > 5000)) return bad("description must be text up to 5000 characters");
    const args = ["calendar", "create_event", "--summary", title, "--startTime", t.start, "--endTime", t.end, "--notificationLevel", "NONE"];
    if (b.description) args.push("--description", html(b.description as string));
    if (b.meet === true) args.push("--addGoogleMeetUrl");
    return finish(await exec(args, true));
  }
  if (!id) return bad("method not allowed", 405);
  if (!notify(b)) return bad("notify must be true or false");
  const base = ["--eventId", id, "--notificationLevel", level(b)];
  if (ev[2] && m === "POST") {
    if (b.response !== "accepted" && b.response !== "tentative" && b.response !== "declined") return bad("response must be accepted, tentative or declined");
    return finish(await exec(["calendar", "respond_to_event", ...base, "--responseStatus", b.response], true));
  }
  if (ev[2]) return bad("method not allowed", 405);
  if (m === "DELETE") return finish(await exec(["calendar", "delete_event", ...base], true));
  if (m === "PATCH") {
    const args = ["calendar", "update_event", ...base];
    if (b.title !== undefined) {
      if (typeof b.title !== "string" || !b.title.trim() || b.title.length > 200) return bad("title must be 1 to 200 characters");
      args.push("--summary", b.title.trim());
    }
    if (b.start !== undefined || b.end !== undefined) {
      const t = span(b);
      if (typeof t === "string") return bad(t);
      args.push("--startTime", t.start, "--endTime", t.end);
    }
    if (b.title === undefined && b.start === undefined && b.end === undefined) return bad("nothing to change");
    return finish(await exec(args, true));
  }
  return bad("method not allowed", 405);
}

export async function calendarRoute(req: Request, url: URL): Promise<Response | undefined> {
  const p = url.pathname;
  if (p !== "/api/calendar" && !p.startsWith("/api/calendar/")) return undefined;
  try {
    if (p === "/api/calendar" && req.method === "GET") {
      const days = Math.min(31, Math.max(1, Number(url.searchParams.get("days")) || 14));
      const fresh = url.searchParams.get("fresh") === "1" && Date.now() - lastFresh > FRESH_GAP;
      if (fresh) lastFresh = Date.now();
      const c = await events(days, fresh ? 0 : TTL);
      const end = new Date();
      end.setHours(0, 0, 0, 0);
      end.setDate(end.getDate() + days);
      return Response.json({ state: c.state, message: c.message, events: c.events.filter((e) => at(e.start) < end), fetchedAt: c.at, lead } satisfies CalList);
    }
    if (p === "/api/calendar/settings" && req.method === "PUT") {
      const v = (await readJson(req)).lead;
      if (!LEADS.includes(v as never)) return bad(`lead must be one of ${LEADS.join(", ")}`);
      lead = v as number;
      mkdirSync(dirname(SETTINGS), { recursive: true });
      writeAtomic(SETTINGS, JSON.stringify({ lead }));
      return Response.json({ lead });
    }
    if (req.method === "GET") return bad("not found", 404);
    return await write(req, p);
  } catch (e) {
    return bad(e instanceof Error ? e.message : String(e), e instanceof CalError && e.state === "signed-out" ? 401 : 502);
  }
}
