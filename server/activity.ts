// /api/activity: the Home charts. Sessions per day and hour from the session files, per-account 5 h load from
// `omp usage --history`. Local time = the server's time zone.
import { dayKey } from "../src/calendar/lib";
import type { Activity } from "../src/lib/protocol";
import { isRec, num, str } from "../src/lib/util";
import { omp } from "./cli";
import { listSessions } from "./scan";

const HOUR = 3_600_000;
const DAYS = 371;
const HEAT_DAYS = 90;
const CACHE_MS = 2 * 60_000;
const USAGE_MS = 10 * 60_000;

type Accounts = Pick<Activity, "accounts" | "accountsError">;
type Entry = { recordedAt: number; email: string; limitId: string; usedFraction: number; status: string };

/** Local midnight `back` days before the one containing `from`. */
const dayStart = (from: Date, back = 0) => new Date(from.getFullYear(), from.getMonth(), from.getDate() - back);

async function readUsage(): Promise<Entry[]> {
  const j: unknown = JSON.parse(await omp(["usage", "--history", "--days", "2", "--provider", "anthropic", "--json"]));
  const out: Entry[] = [];
  for (const e of isRec(j) && Array.isArray(j.entries) ? j.entries : []) {
    if (!isRec(e)) continue;
    const recordedAt = num(e.recordedAt);
    const email = str(e.email);
    const limitId = str(e.limitId);
    const usedFraction = num(e.usedFraction);
    if (recordedAt === undefined || !email || !limitId || usedFraction === undefined) continue;
    out.push({ recordedAt, email, limitId, usedFraction, status: str(e.status) ?? "ok" });
  }
  return out.sort((a, b) => a.recordedAt - b.recordedAt);
}

function accountLoad(entries: Entry[], from: number): Accounts["accounts"] {
  const by = new Map<string, Accounts["accounts"][number]>();
  for (const e of entries) {
    let a = by.get(e.email);
    if (!a) by.set(e.email, (a = { email: e.email, hours: Array<number | null>(24).fill(null), weekLeft: null, status: "unknown" }));
    if (e.limitId === "anthropic:7d") a.weekLeft = Math.round(100 - e.usedFraction * 100);
    else if (e.limitId === "anthropic:5h") {
      a.status = e.status;
      const i = Math.floor((e.recordedAt - from) / HOUR);
      if (i >= 0 && i < 24) a.hours[i] = Math.max(a.hours[i] ?? 0, e.status === "exhausted" ? 1 : e.usedFraction);
    }
  }
  return [...by.values()].sort((a, b) => a.email.localeCompare(b.email));
}

let usage: { at: number; from: number; data: Accounts } | undefined;
let usageLoad: Promise<void> | undefined;

/** Cached 10 min, failures too, so a broken omp is not spawned on every request. */
async function accountsFor(now: number): Promise<{ from: number; data: Accounts }> {
  const from = new Date(now).setMinutes(0, 0, 0) - 23 * HOUR;
  if (!usage || now - usage.at >= USAGE_MS) {
    usageLoad ??= readUsage()
      .then((entries): Accounts => ({ accounts: accountLoad(entries, from) }))
      .catch((e: unknown): Accounts => ({ accounts: [], accountsError: e instanceof Error ? e.message : String(e) }))
      .then((data) => void (usage = { at: Date.now(), from, data }))
      .finally(() => (usageLoad = undefined));
    await usageLoad;
  }
  // between refreshes the buckets keep their own start: they were built against `usage.from`
  return { from: usage?.from ?? from, data: usage?.data ?? { accounts: [] } };
}

/** Forces the next /api/activity to re-read account history, e.g. after a login. */
export function invalidateActivityAccounts() {
  usage = undefined;
  cache = undefined;
}

async function build(now: number): Promise<Activity> {
  const today = dayStart(new Date(now));
  const first = dayStart(today, DAYS - 1).getTime();
  const heatFrom = dayStart(today, HEAT_DAYS - 1).getTime();
  const counts = new Map<string, number>();
  const hourly = Array<number>(24).fill(0);
  const weekHour = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const todayMs = today.getTime();

  for (const s of await listSessions()) {
    if (s.created >= first) {
      const d = new Date(s.created);
      counts.set(dayKey(d), (counts.get(dayKey(d)) ?? 0) + 1);
      if (s.created >= heatFrom) (weekHour[d.getDay()] as number[])[d.getHours()]!++;
    }
    const hours = new Set<number>();
    for (const t of [s.created, s.active]) if (t >= todayMs && t <= now) hours.add(new Date(t).getHours());
    for (const h of hours) hourly[h]!++;
  }

  const days = Array.from({ length: DAYS }, (_, i) => {
    const date = dayKey(dayStart(today, DAYS - 1 - i));
    return { date, count: counts.get(date) ?? 0 };
  });
  const last = days.length - 1;
  let streak = 0;
  for (let i = days[last]!.count ? last : last - 1; i >= 0 && days[i]!.count > 0; i--) streak++;
  let longest = 0;
  let run = 0;
  for (const d of days) longest = Math.max(longest, (run = d.count ? run + 1 : 0));

  const acc = await accountsFor(now);
  return {
    generatedAt: now,
    days,
    today: hourly,
    weekHour,
    totals: { today: days[last]!.count, week: days.slice(-7).reduce((n, d) => n + d.count, 0), streak, longest },
    accounts: acc.data.accounts,
    hoursFrom: acc.from,
    ...(acc.data.accountsError && { accountsError: acc.data.accountsError }),
  };
}

let cache: { at: number; data: Promise<Activity> } | undefined;

export async function activityRoute(req: Request, url: URL): Promise<Response | undefined> {
  if (url.pathname !== "/api/activity") return undefined;
  if (req.method !== "GET") return new Response("method not allowed", { status: 405 });
  const now = Date.now();
  if (!cache || now - cache.at >= CACHE_MS) {
    const data = build(now);
    cache = { at: now, data };
    data.catch(() => cache?.data === data && (cache = undefined));
  }
  try {
    return Response.json(await cache.data);
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 });
  }
}
