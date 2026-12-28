import { expect, test } from "bun:test";
import type { Slim } from "../calendar/types";
import { BLOCK_MARKER } from "../calendar/lib";
import { buildItems, clip, codingText, layout, moved, nudged, resized, selection, SNAP, snap, snapDown, withEdits } from "./grid";
import type { Block } from "./types";

const MIN = 60_000;
const t = (h: number, m = 0, d = 30) => new Date(2026, 10, d, h, m).getTime();
const day = t(0);

test("snap rounds to the nearest quarter hour, snapDown floors", () => {
  expect(snap(t(9, 7))).toBe(t(9, 0));
  expect(snap(t(9, 8))).toBe(t(9, 15));
  expect(snap(t(9, 22, 30))).toBe(t(9, 15));
  expect(snapDown(t(9, 29))).toBe(t(9, 15));
  expect(snapDown(t(9, 15))).toBe(t(9, 15));
});

test("selection is snapped, at least 15 minutes, either direction, inside the day", () => {
  expect(selection(t(10, 2), t(10, 3), day)).toEqual({ start: t(10, 0), end: t(10, 15) });
  expect(selection(t(10, 2), t(11, 10), day)).toEqual({ start: t(10, 0), end: t(11, 15) });
  expect(selection(t(10, 20), t(9, 40), day)).toEqual({ start: t(9, 30), end: t(10, 30) });
  expect(selection(t(23, 50), t(30, 0, 30), day).end).toBe(t(0, 0, 31));
});

test("move keeps the length and snaps the start, also across days", () => {
  const e = { start: t(10, 0), end: t(10, 50) };
  expect(moved(e, t(10, 10), t(10, 40))).toEqual({ start: t(10, 30), end: t(11, 20) });
  expect(moved(e, t(10, 10), t(10, 10, 31)).start).toBe(t(10, 0, 31));
  expect(moved(e, t(10, 10), t(10, 17)).start).toBe(t(10, 0));
});

test("resize snaps the end and never goes under 15 minutes", () => {
  const e = { start: t(10, 0), end: t(11, 0) };
  expect(resized(e, t(12, 8))).toEqual({ start: t(10, 0), end: t(12, 15) });
  expect(resized(e, t(9, 0))).toEqual({ start: t(10, 0), end: t(10, 15) });
});

test("arrow nudges: move by 15 minutes, resize only the end", () => {
  const e = { start: t(10, 0), end: t(10, 30) };
  expect(nudged(e, 1, false)).toEqual({ start: t(10, 15), end: t(10, 45) });
  expect(nudged(e, -1, true)).toEqual({ start: t(10, 0), end: t(10, 15) });
  expect(nudged({ start: t(10, 0), end: t(10, 15) }, -1, true).end).toBe(t(10, 15));
});

test("clip cuts an event to one day", () => {
  const e = { start: t(22), end: t(2, 0, 31) };
  expect(clip(e, day)).toEqual({ start: t(22), end: t(0, 0, 31) });
  expect(clip(e, t(0, 0, 31))).toEqual({ start: t(0, 0, 31), end: t(2, 0, 31) });
  expect(clip(e, t(0, 0, 29))).toBeNull();
});

test("overlapping events sit side by side, separate ones keep the full width", () => {
  const p = layout([
    { start: t(9), end: t(10) },
    { start: t(9, 30), end: t(10, 30) },
    { start: t(12), end: t(13) },
    { start: t(10), end: t(11) }, // touches the first (ends when it starts) and overlaps the second
  ]);
  expect(p[0]).toEqual({ col: 0, cols: 2 });
  expect(p[1]).toEqual({ col: 1, cols: 2 });
  expect(p[2]).toEqual({ col: 0, cols: 1 });
  expect(p[3]).toEqual({ col: 0, cols: 2 });
});

test("three-way overlap needs three columns; a short event keeps a visible 15 minute slot", () => {
  const p = layout([
    { start: t(9), end: t(11) },
    { start: t(9, 15), end: t(9, 45) },
    { start: t(9, 30), end: t(10) },
    { start: t(9, 5), end: t(9, 5) },
  ]);
  expect(p.map((x) => x.cols)).toEqual([3, 3, 3, 3]);
  expect(p.map((x) => x.col)).toEqual([0, 2, 1, 1]);
  expect(layout([{ start: t(9), end: t(9) }, { start: t(9, 10), end: t(9, 20) }]).map((x) => x.cols)).toEqual([2, 2]);
});

const ev = (id: string, title: string, start: number, end: number, extra: Partial<Slim> = {}): Slim => ({
  id,
  title,
  start: new Date(start).toISOString(),
  end: new Date(end).toISOString(),
  allDay: false,
  attendees: [],
  guests: 0,
  canRsvp: false,
  eventType: "DEFAULT",
  recurring: false,
  ...extra,
});
const block = (start: number, end: number, extra: Partial<Block> = {}): Block => ({ email: "a@x.com", start, end, model: "Opus", kind: "fresh", title: "Code · a · Opus", ...extra });

test("a plan block that is already on the calendar shows once; the rest show as planned", () => {
  const synced = ev("c1", "Code · a · Opus", t(9), t(11), { description: BLOCK_MARKER });
  const meeting = ev("m1", "Standup", t(10), t(10, 30));
  const items = buildItems([meeting, synced], [block(t(9, 5), t(11)), block(t(14), t(16))], [], true);
  expect(items.map((i) => i.key).sort()).toEqual(["e:c1", "e:m1", `p:a@x.com|${t(14)}|fresh`].sort());
  expect(items.find((i) => i.key === "e:c1")?.planned).toBe(false);
  expect(items.find((i) => i.planned)?.id).toBeUndefined();
  expect(items.find((i) => i.key === "e:m1")?.coding).toBe(false);
});

test("pinned blocks match by event id and carry the pin; calendar events with the marker but no plan block still show", () => {
  const moved = ev("c1", "Code · a · Opus", t(13), t(14), { description: BLOCK_MARKER });
  const stray = ev("c2", "Code · b · Sonnet", t(16), t(17), { description: BLOCK_MARKER });
  const items = buildItems([moved, stray], [block(t(13), t(14), { pinned: true, eventId: "c1" })], ["c1"], true);
  expect(items.map((i) => i.key)).toEqual(["e:c1", "e:c2"]);
  expect(items[0]?.pinned).toBe(true);
  expect(items[1]?.pinned).toBe(false);
  expect(items.every((i) => i.coding)).toBe(true);
});

test("invitations and read-only calendars are not draggable", () => {
  const invite = ev("i1", "Review", t(10), t(11), { canRsvp: true });
  const own = ev("o1", "Lunch", t(12), t(13));
  expect(buildItems([invite, own], [], [], true).map((i) => i.editable)).toEqual([false, true]);
  expect(buildItems([own], [block(t(14), t(15))], [], false).every((i) => !i.editable)).toBe(true);
});

test("withEdits overlays optimistic times by key", () => {
  const items = buildItems([ev("o1", "Lunch", t(12), t(13))], [], [], true);
  const out = withEdits(items, new Map([["e:o1", { start: t(12, 15), end: t(13, 15) }]]));
  expect(out[0]).toMatchObject({ start: t(12, 15), end: t(13, 15) });
  expect(items[0]?.start).toBe(t(12));
});

test("coding text drops the Code prefix and keeps Leftover", () => {
  expect(codingText("Code · a · Opus")).toBe("a · Opus");
  expect(codingText("Leftover · a · 40% left")).toBe("Leftover · a · 40% left");
  expect(SNAP).toBe(15 * MIN);
});
