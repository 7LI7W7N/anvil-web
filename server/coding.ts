// Coding windows: reads usage, history and meetings, plans, then steers omp's account order, coding blocks on the
// primary Google calendar and pushes. The planner (server/planner.ts) is pure; this file holds every side effect.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { at, localIso } from "../src/calendar/lib";
import type { AccountState, Block, CodingStatus, HistoryEntry, Pin, Plan, Stats } from "../src/coding/types";
import { errText, isRec, num, readJson, str } from "../src/lib/util";
import { answer, BLOCK_MARKER, CalError, checked, events, exec, forget } from "./calendar";
import { getUsage, omp } from "./cli";
import { writeAtomic } from "./files";
import { plan, stats } from "./planner";
import { pushAll } from "./push";
import { HOME } from "./scan";

const TICK = 5 * 60_000;
const HOUR = 3_600_000;
const SPARE = "Anvil · spare";
const PARK = "2000-01-01";
const MIN15 = 15 * 60_000;

let last: Plan | undefined;
let calendar: CodingStatus["calendar"] = "ok";
let message: string | undefined;
let lastSync: number | null = null;
let running: Promise<void> | undefined;

// ---- inputs -----------------------------------------------------------------------------------------------------

let history: { at: number; stats: Stats } | undefined;

async function getStats(now: number): Promise<Stats> {
  if (history && now - history.at < HOUR) return history.stats;
  const j: unknown = JSON.parse(await omp(["usage", "--history", "--days", "14", "--provider", "anthropic", "--json"]));
  const entries: HistoryEntry[] = [];
  for (const e of isRec(j) && Array.isArray(j.entries) ? j.entries : []) {
    if (!isRec(e)) continue;
    const recordedAt = num(e.recordedAt);
    const email = str(e.email);
    const limitId = str(e.limitId);
    const usedFraction = num(e.usedFraction);
    if (recordedAt === undefined || !email || !limitId || usedFraction === undefined) continue;
    entries.push({ recordedAt, email, limitId, usedFraction, resetsAt: num(e.resetsAt) });
  }
  history = { at: now, stats: stats(entries, now) };
  return history.stats;
}

async function meetings(now: number): Promise<{ start: number; end: number }[]> {
  const c = await events(7);
  if (c.state !== "ok") return [];
  return c.events
    .filter((e) => !e.allDay && e.selfResponse !== "declined" && !e.description?.includes(BLOCK_MARKER))
    .map((e) => ({ start: at(e.start).getTime(), end: at(e.end).getTime() }))
    .filter((m) => m.end > now);
}

// ---- omp account priorities -------------------------------------------------------------------------------------

type Policy = { provider: string; account?: { email?: string }; priority: number };
const order = (ps: Policy[]) => ps.filter((p) => p.provider === "anthropic").sort((a, b) => b.priority - a.priority).map((p) => p.account?.email).join();

let policyLock: Promise<unknown> = Promise.resolve();
let lastWritten: string | undefined;
let lastWriteAt = 0;

function steer(p: Plan, now: number): Promise<unknown> {
  const run = async () => {
    const want = Object.entries(p.priority).map(([email, priority]) => ({ provider: "anthropic", account: { email }, priority }));
    const wantOrder = order(want);
    if (wantOrder === lastWritten || (lastWritten !== undefined && now - lastWriteAt < 30 * 60_000)) return;
    const cur: unknown = JSON.parse(await omp(["config", "get", "auth.accountPolicies", "--json"]));
    const curPolicies = (isRec(cur) && Array.isArray(cur.value) ? cur.value : []) as Policy[];
    if (order(curPolicies) === wantOrder) return void (lastWritten = wantOrder);
    // ponytail: overwrites hand-set anthropic priorities; only non-anthropic entries are kept.
    const next = [...curPolicies.filter((x) => x.provider !== "anthropic"), ...want];
    await omp(["config", "set", "auth.accountPolicies", JSON.stringify(next), "--json"]);
    lastWritten = wantOrder;
    lastWriteAt = now;
  };
  const r = policyLock.then(run, run);
  policyLock = r.catch(() => undefined);
  return r;
}

// ---- coding blocks on the primary calendar ----------------------------------------------------------------------

const gw = async (args: string[], writes: boolean): Promise<unknown> => {
  const out = await exec(args, writes);
  if ("pending" in out) {
    await answer(out.pending.id, "DENY_ONCE");
    throw new CalError("error", `Google asked for approval: ${out.pending.prompt}`);
  }
  return JSON.parse(checked(out.run) || "{}");
};

let lastBlocks = 0;

type Pooled = { id: string; title: string; start: number; end: number };

async function pool(from: Date, to: Date): Promise<Pooled[]> {
  const j = await gw(["calendar", "list_events", "--startTime", localIso(from), "--endTime", localIso(to), "--orderBy", "startTime", "--pageSize", "250"], false);
  return (isRec(j) && Array.isArray(j.events) ? j.events : [])
    .filter((e): e is Record<string, unknown> => isRec(e) && e.status !== "cancelled" && (str(e.description) ?? "").includes(BLOCK_MARKER))
    .flatMap((e) => {
      const eid = str(e.id);
      const s = isRec(e.start) ? str(e.start.dateTime) : undefined;
      const en = isRec(e.end) ? str(e.end.dateTime) : undefined;
      return eid && s && en ? [{ id: eid, title: str(e.summary) ?? "", start: new Date(s).getTime(), end: new Date(en).getTime() }] : [];
    });
}

const same = (a: Pooled, b: { title: string; start: number; end: number }) => a.title === b.title && Math.abs(a.start - b.start) <= MIN15 && Math.abs(a.end - b.end) <= MIN15;
const parked = (e: Pooled) => localIso(new Date(e.start)).startsWith(PARK);
const times = (s: number, e: number) => ["--startTime", localIso(new Date(s)), "--endTime", localIso(new Date(e))];

async function syncBlocks(blocks: Block[], now: number): Promise<void> {
  if (now - lastBlocks < 10 * 60_000) return;
  lastBlocks = now;
  try {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    const a = await pool(new Date(day.getTime() - 86_400_000), new Date(day.getTime() + 3 * 86_400_000));
    const b = await pool(new Date(2000, 0, 1), new Date(2000, 0, 2));
    // Pinned blocks are the user's: their events are never matched by index, rewritten or parked.
    const mine = new Set(pinnedIds());
    const events = [...a.sort((x, y) => x.start - y.start), ...b].filter((e) => !mine.has(e.id));
    const planned = blocks.filter((blk) => !blk.pinned);
    const todo: string[][] = [];
    planned.forEach((blk, i) => {
      const e = events[i];
      const want = { title: blk.title, start: blk.start, end: blk.end };
      if (!e) todo.push(["create_event", "--summary", blk.title, ...times(blk.start, blk.end), "--description", BLOCK_MARKER, "--useDefaultReminders=false", "--availability", "AVAILABILITY_FREE", "--colorId", "3"]);
      else if (!same(e, want)) todo.push(["update_event", "--eventId", e.id, "--summary", blk.title, ...times(blk.start, blk.end)]);
    });
    // ponytail: leftovers are parked on 2000-01-01, not deleted: deletes need Google's human approval.
    for (const e of events.slice(planned.length)) {
      if (!parked(e) || e.title !== SPARE) {
        todo.push(["update_event", "--eventId", e.id, "--summary", SPARE, ...times(new Date(2000, 0, 1).getTime(), new Date(2000, 0, 1, 0, 15).getTime())]);
      }
    }
    for (const t of todo) await gw(["calendar", t[0] as string, ...t.slice(1), "--notificationLevel", "NONE"], true);
    if (todo.length) forget();
    calendar = "ok";
    message = undefined;
  } catch (e) {
    calendar = e instanceof CalError && e.state === "signed-out" ? "signed-out" : "error";
    message = e instanceof Error ? e.message : String(e);
  }
}

// ---- pinned blocks ----------------------------------------------------------------------------------------------
// A block the user placed by hand (drag, resize) is pinned: the planner plans around it and syncBlocks never touches its
// event. Stored beside Anvil's other state, written atomically (same pattern as server/folders.ts).

const PINS_FILE = process.env.ANVIL_CODING_FILE ?? join(HOME, ".omp", "agent", "anvil-web", "coding.json");
const DAY = 86_400_000;
/** A pin just written is not reconciled against the calendar for this long: the event list may still be the old one. */
const SETTLE = 3 * 60_000;
const EVENT_ID = /^[A-Za-z0-9][\w-]{0,199}$/;

let pinList: Pin[] | undefined;
let inputs: { accounts: AccountState[]; stats: Stats; meetings: { start: number; end: number }[] } | undefined;

function asPin(v: unknown): Pin[] {
  if (!isRec(v)) return [];
  const [email, title, eventId, start, end, written] = [str(v.email), str(v.title), str(v.eventId), num(v.start), num(v.end), num(v.at)];
  if (email === undefined || !title || !eventId || start === undefined || end === undefined || written === undefined) return [];
  return [{ email, start, end, model: v.model === "Opus" ? "Opus" : "Sonnet", kind: v.kind === "burn" ? "burn" : "fresh", title, pinned: true, eventId, at: written }];
}

function readPins(): Pin[] {
  if (pinList) return pinList;
  try {
    const v: unknown = JSON.parse(readFileSync(PINS_FILE, "utf8"));
    pinList = (isRec(v) && Array.isArray(v.pins) ? v.pins : []).flatMap(asPin);
  } catch {
    pinList = []; // no file yet, or unreadable: start empty
  }
  return pinList;
}

function storePins(next: Pin[]): void {
  mkdirSync(dirname(PINS_FILE), { recursive: true });
  writeAtomic(PINS_FILE, JSON.stringify({ version: 1, pins: next }));
  pinList = next;
}

const pinnedIds = () => readPins().map((p) => p.eventId);

/** Plan again from the last inputs, so a pin shows up without waiting for the next tick. */
function replan(): void {
  if (inputs) last = plan(inputs.accounts, inputs.stats, inputs.meetings, Date.now(), readPins());
}

/** Pins follow their calendar event: moved in Google, they stay pinned at the new time; deleted there, the pin goes. Old pins expire. */
async function reconcilePins(now: number): Promise<void> {
  const all = readPins();
  const day = new Date(now).setHours(0, 0, 0, 0);
  const mine = all.filter((p) => p.end >= day - DAY);
  const c = mine.length ? await events(7) : undefined;
  const byId = new Map(c?.state === "ok" ? c.events.map((e) => [e.id, e] as const) : []);
  const horizon = day + (c?.days ?? 0) * DAY;
  const next = mine.flatMap((p) => {
    if (c?.state !== "ok" || now - p.at < SETTLE) return [p];
    const e = byId.get(p.eventId);
    if (!e) return p.start >= day && p.end <= horizon ? [] : [p];
    if (e.allDay) return [p];
    const [start, end] = [at(e.start).getTime(), at(e.end).getTime()];
    return [start === p.start && end === p.end ? p : { ...p, start, end }];
  });
  if (next.length !== all.length || next.some((p, i) => p !== all[i])) storePins(next);
}

const bad = (msg: string, status = 400) => new Response(msg, { status });

/** POST /api/coding/pin (place a block and pin it) and POST /api/coding/unpin ({ eventId }). */
async function pinRoute(req: Request, unpin: boolean): Promise<Response> {
  if (req.method !== "POST") return bad("method not allowed", 405);
  const b = await readJson(req);
  const eventId = str(b.eventId);
  if (eventId !== undefined && !EVENT_ID.test(eventId)) return bad("bad event id");
  const done = (id: string | undefined) => Response.json({ ok: true, ...(id && { eventId: id }), pinned: pinnedIds() });
  if (unpin) {
    if (!eventId) return bad("eventId is required");
    storePins(readPins().filter((p) => p.eventId !== eventId));
    replan();
    lastBlocks = 0;
    return done(undefined);
  }
  const [start, end] = [num(b.start), num(b.end)];
  if (start === undefined || end === undefined || !(end > start) || end - start > DAY) return bad("start and end must be epoch ms, end after start, at most 24 h apart");
  const prior = eventId ? readPins().find((p) => p.eventId === eventId) : undefined;
  const title = (str(b.title) ?? prior?.title ?? "").trim();
  if (!title || title.length > 200) return bad("title must be 1 to 200 characters");
  try {
    let id = eventId;
    if (id) await gw(["calendar", "update_event", "--eventId", id, ...times(start, end), "--notificationLevel", "NONE"], true);
    else {
      const j = await gw(["calendar", "create_event", "--summary", title, ...times(start, end), "--description", BLOCK_MARKER, "--useDefaultReminders=false", "--availability", "AVAILABILITY_FREE", "--colorId", "3", "--notificationLevel", "NONE"], true);
      id = isRec(j) ? (str(j.id) ?? (isRec(j.event) ? str(j.event.id) : undefined)) : undefined;
      if (!id) throw new Error("Google did not return the new event's id");
    }
    const parts = title.split(" · ");
    const email = str(b.email) ?? prior?.email ?? Object.keys(last?.priority ?? {}).find((e) => e.split("@")[0] === parts[1]) ?? "";
    const model = b.model === "Opus" || b.model === "Sonnet" ? b.model : (prior?.model ?? (parts[2] === "Opus" ? "Opus" : "Sonnet"));
    const kind = b.kind === "fresh" || b.kind === "burn" ? b.kind : (prior?.kind ?? (parts[0] === "Leftover" ? "burn" : "fresh"));
    storePins([...readPins().filter((p) => p.eventId !== id), { email, start, end, model, kind, title, pinned: true, eventId: id, at: Date.now() }]);
    forget();
    replan();
    lastBlocks = 0;
    return done(id);
  } catch (e) {
    return bad(errText(e), e instanceof CalError && e.state === "signed-out" ? 401 : 502);
  }
}

// ---- pushes -----------------------------------------------------------------------------------------------------

let prevUsable: boolean | undefined;
const pushedAt = new Map<string, number>();
const expired = new Set<string>();
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function notify(p: Plan, s: Stats, now: number): void {
  const usable = p.usableNow.length > 0;
  const was = prevUsable;
  prevUsable = usable;
  if (s.activeHours[new Date(now).getHours()]! < 0.15) return;
  const send = (kind: string, key: string, title: string, body: string) => {
    if (now - (pushedAt.get(kind) ?? 0) < 2 * HOUR) return false;
    pushedAt.set(kind, now);
    void pushAll({ title, body, tag: `coding-${key}`, kind: "coding", open: { view: "home" } }).catch((e: unknown) => console.error("coding push failed:", e));
    return true;
  };
  if (was === true && !usable) send("hot", "hot", "All accounts busy", p.resumeAt ? `Resume at ${clock(p.resumeAt)}` : "No refill time known");
  if (was === false && usable) send("resume", "resume", "Accounts refilled", `${p.usableNow.length} accounts ready · ~${p.budgetHours} h left today`);
  for (const x of p.expiring) {
    const key = `${x.email}${x.resetsAt}`;
    if (x.leftPct < 30 || x.resetsAt - now > 6 * HOUR || expired.has(key)) continue;
    if (send("expiring", key, "Weekly leftover expiring", `${x.email.split("@")[0]}: ${x.leftPct}% left, resets ${clock(x.resetsAt)}`)) expired.add(key);
  }
}

// ---- tick and routes --------------------------------------------------------------------------------------------

async function run(): Promise<void> {
  const now = Date.now();
  try {
    const usage = await getUsage();
    const accounts: AccountState[] = usage.accounts.map((a) => {
      const five = a.windows.find((w) => w.id === "5h");
      const week = a.windows.find((w) => w.id === "7d");
      return { email: a.email, fiveUsed: five?.usedPct ?? 0, fiveResetsAt: five?.resetsAt ?? null, weekUsed: week?.usedPct ?? 0, weekResetsAt: week?.resetsAt ?? null };
    });
    const s = await getStats(now);
    const busy = await meetings(now).catch(() => []);
    await reconcilePins(now).catch((e: unknown) => console.error("coding pins failed:", e));
    inputs = { accounts, stats: s, meetings: busy };
    const p = plan(accounts, s, busy, now, readPins());
    last = p;
    lastSync = now;
    if (process.env.ANVIL_PREVIEW === "1") return; // UI preview copy: read the plan, never write priorities, pushes or blocks
    await steer(p, now).catch((e: unknown) => console.error("coding priorities failed:", e));
    notify(p, s, now);
    await syncBlocks(p.blocks, now);
  } catch (e) {
    calendar = "error";
    message = e instanceof Error ? e.message : String(e);
  }
}

const tick = () => (running ??= run().finally(() => (running = undefined)));

export function startCoding(): void {
  const safe = () => void tick().catch((e: unknown) => console.error("coding tick failed:", e));
  setTimeout(safe, 30_000).unref();
  setInterval(safe, TICK).unref();
}

export async function codingRoute(req: Request, url: URL): Promise<Response | undefined> {
  if (url.pathname === "/api/coding/pin" || url.pathname === "/api/coding/unpin") return pinRoute(req, url.pathname.endsWith("/unpin"));
  if (url.pathname !== "/api/coding") return undefined;
  if (req.method !== "GET") return new Response("method not allowed", { status: 405 });
  if (!last) await tick();
  return Response.json({ plan: last ?? null, calendar, ...(message && { message }), lastSync, pinned: pinnedIds() } satisfies CodingStatus);
}
