import { expect, test } from "bun:test";
import type { AccountState, Block, HistoryEntry, Stats } from "../src/coding/types";
import { plan, stats } from "./planner";

const H = 3_600_000;
const now = new Date(2026, 10, 30, 9, 10).getTime();
const st: Stats = { burnPerHour: 35, weekPerFive: 15, activeHours: Array(24).fill(1), waste: {} };
const acc = (email: string, o: Partial<AccountState> = {}): AccountState => ({
  email,
  fiveUsed: 0,
  fiveResetsAt: null,
  weekUsed: 20,
  weekResetsAt: now + 5 * 24 * H,
  ...o,
});

test("priority favors soon-expiring leftover, exhausted last", () => {
  const p = plan(
    [
      acc("slow@x.com", { weekUsed: 10 }),
      acc("soon@x.com", { weekUsed: 20, weekResetsAt: now + 6 * H }),
      acc("dead@x.com", { weekUsed: 99 }),
    ],
    st,
    [],
    now,
  ).priority;
  expect(p["soon@x.com"]!).toBeGreaterThan(p["slow@x.com"]!);
  expect(p["dead@x.com"]).toBe(Math.min(...Object.values(p)));
});

test("resumeAt is earliest five-hour reset, null when one usable", () => {
  const a = acc("a@x.com", { fiveUsed: 90, fiveResetsAt: now + 3 * H });
  const b = acc("b@x.com", { fiveUsed: 90, fiveResetsAt: now + 2 * H });
  expect(plan([a, b], st, [], now).resumeAt).toBe(now + 2 * H);
  expect(plan([a, acc("c@x.com")], st, [], now).resumeAt).toBeNull();
});

test("blocks avoid meetings and cap at 6", () => {
  const meeting = { start: now + 1 * H, end: now + 3 * H };
  const accounts = ["a", "b", "c", "d", "e", "f"].map((n) => acc(`${n}@x.com`, { fiveResetsAt: now + 4 * H }));
  const { blocks } = plan(accounts, st, [meeting], now);
  expect(blocks.length).toBeGreaterThan(0);
  expect(blocks.length).toBeLessThanOrEqual(6);
  expect(blocks.every((b) => b.end <= meeting.start || b.start >= meeting.end)).toBe(true);
});

test("stats: burn rate and waste", () => {
  const t0 = new Date(2026, 10, 29, 10).getTime();
  const e = (limitId: string, at: number, used: number, resetsAt: number): HistoryEntry => ({
    recordedAt: at,
    email: "a@x.com",
    limitId,
    usedFraction: used,
    resetsAt,
  });
  const s = stats(
    [
      e("anthropic:5h", t0, 0.2, t0 + 4 * H),
      e("anthropic:5h", t0 + H, 0.5, t0 + 4 * H),
      e("anthropic:7d", t0, 0.6, t0 - H),
      e("anthropic:7d", t0 + H, 0.7, t0 + 100 * H),
    ],
    now,
  );
  expect(s.burnPerHour).toBeCloseTo(30);
  expect(s.waste["a@x.com"]).toBeCloseTo(40);
});

test("long span gets several non-overlapping blocks on 5-minute boundaries", () => {
  const { blocks } = plan(
    ["a", "b", "c"].map((n) => acc(`${n}@x.com`)),
    { ...st, activeHours: Array(24).fill(0.5) },
    [],
    now,
  );
  expect(blocks.length).toBeGreaterThan(1);
  expect(blocks.every((b, i) => i === 0 || b.start >= blocks[i - 1]!.end)).toBe(true);
  expect(blocks.every((b) => b.start % 300_000 === 0 && b.end % 300_000 === 0)).toBe(true);
});

test("open slots follow the busier half of the day", () => {
  const activeHours = Array.from({ length: 24 }, (_, h) => (h < 12 ? 0.5 : 0.2));
  const { blocks } = plan(["a", "b", "c"].map((n) => acc(`${n}@x.com`)), { ...st, activeHours }, [], now);
  expect(blocks.length).toBeGreaterThan(0);
  expect(blocks.every((b) => (activeHours[new Date(b.start).getHours()] ?? 0) === 0.5)).toBe(true);
});

test("adjacent fills by one account merge into one block", () => {
  const { blocks } = plan([acc("a@x.com", { fiveUsed: 60 })], { ...st, burnPerHour: 40, weekPerFive: 1 }, [], now);
  const fresh = blocks.filter((b) => b.kind === "fresh");
  expect(fresh.every((b, i) => i === 0 || b.start > fresh[i - 1]!.end)).toBe(true);
});

const pin = (email: string, start: number, end: number): Block => ({ email, start, end, model: "Opus", kind: "fresh", title: `Code · ${email.split("@")[0]} · Opus`, pinned: true, eventId: `ev-${start}` });

test("pinned blocks stay exactly where the user put them and the rest is planned around them", () => {
  const accounts = ["a", "b", "c"].map((n) => acc(`${n}@x.com`));
  const pinned = pin("a@x.com", now + 2 * H, now + 4 * H + 20 * 60_000);
  const free = plan(accounts, st, [], now).blocks;
  expect(free.some((b) => b.start < pinned.end && b.end > pinned.start)).toBe(true); // the unpinned plan wanted that time

  const { blocks } = plan(accounts, st, [], now, [pinned]);
  expect(blocks.filter((b) => b.pinned)).toEqual([pinned]);
  const rest = blocks.filter((b) => !b.pinned);
  expect(rest.length).toBeGreaterThan(0);
  expect(rest.every((b) => b.end <= pinned.start || b.start >= pinned.end)).toBe(true);
  // The pinned block opens a five-hour window on its account: no planned block of a@x.com starts inside it.
  expect(rest.every((b) => b.email !== "a@x.com" || b.start < pinned.start || b.start >= pinned.start + 5 * H)).toBe(true);
  expect(blocks.every((b, i) => i === 0 || b.start >= blocks[i - 1]!.start)).toBe(true);
});

test("a pinned block that is over is dropped; every pin still ahead is kept even past the cap", () => {
  const accounts = ["a", "b", "c"].map((n) => acc(`${n}@x.com`));
  const old = pin("a@x.com", now - 3 * H, now - H);
  const ahead = Array.from({ length: 7 }, (_, i) => pin("b@x.com", now + (2 + i * 3) * H, now + (3 + i * 3) * H));
  const { blocks } = plan(accounts, st, [], now, [old, ...ahead]);
  expect(blocks.some((b) => b.eventId === old.eventId)).toBe(false);
  expect(blocks.filter((b) => b.pinned)).toHaveLength(7);
});
