// Pure helpers behind the Home planner: 15 minute snapping, drag maths, overlap layout and the merge of Google events with
// Anvil's coding blocks into one list. No DOM and no React, so they are unit tested (grid.test.ts). Times are epoch ms.
import { at, BLOCK_MARKER } from "../calendar/lib";
import type { Slim } from "../calendar/types";
import type { Block } from "./types";

export const MIN = 60_000;
export const HOUR = 3_600_000;
export const SNAP = 15 * MIN;

export type Seg = { start: number; end: number };

const tzOffset = (ms: number) => new Date(ms).getTimezoneOffset() * MIN;

/** Nearest 15 minute mark of the local clock. */
export const snap = (ms: number): number => Math.round((ms - tzOffset(ms)) / SNAP) * SNAP + tzOffset(ms);
/** The 15 minute mark at or before `ms`. */
export const snapDown = (ms: number): number => Math.floor((ms - tzOffset(ms)) / SNAP) * SNAP + tzOffset(ms);

export const startOfDay = (ms: number): number => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
export const addDays = (ms: number, n: number): number => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
};

export const VIEWS = { day: 1, "3days": 3, week: 7 } as const;
export type View = keyof typeof VIEWS;

/** Local midnights of the `n` days from `anchor`. */
export const daysFrom = (anchor: number, n: number): number[] => Array.from({ length: n }, (_, i) => addDays(anchor, i));

/** The part of `s` inside the day starting at `dayStart`, or null when it does not touch that day. */
export function clip(s: Seg, dayStart: number): Seg | null {
  const next = addDays(dayStart, 1);
  if (s.end <= dayStart || s.start >= next) return null;
  return { start: Math.max(s.start, dayStart), end: Math.min(s.end, next) };
}

// ---- drags ------------------------------------------------------------------------------------------------------

/** Empty-space drag: `anchor` is where the pointer went down, `cur` where it is now, both inside the day at `dayStart`. At least 15 minutes. */
export function selection(anchor: number, cur: number, dayStart: number): Seg {
  const lo = dayStart;
  const hi = addDays(dayStart, 1);
  const a = Math.min(Math.max(snapDown(anchor), lo), hi - SNAP);
  const c = Math.min(Math.max(cur, lo), hi);
  if (c >= a) return { start: a, end: Math.min(hi, Math.max(a + SNAP, snap(c))) };
  return { start: Math.max(lo, snapDown(c)), end: a + SNAP };
}

/** Event body drag: the pointer moved from `grab` to `to`; the start snaps to 15 minutes and the length is kept. */
export function moved(orig: Seg, grab: number, to: number): Seg {
  const start = snap(orig.start + (to - grab));
  return { start, end: start + (orig.end - orig.start) };
}

/** Bottom-edge drag: the end follows the pointer, snapped, at least 15 minutes after the start. */
export function resized(orig: Seg, to: number): Seg {
  return { start: orig.start, end: Math.max(snap(to), orig.start + SNAP) };
}

/** Arrow keys: 15 minutes earlier or later (`dir` -1 or 1); `resize` moves only the end. */
export function nudged(orig: Seg, dir: -1 | 1, resize: boolean): Seg {
  if (resize) return { start: orig.start, end: Math.max(orig.end + dir * SNAP, orig.start + SNAP) };
  return { start: orig.start + dir * SNAP, end: orig.end + dir * SNAP };
}

// ---- overlap layout ---------------------------------------------------------------------------------------------

export type Placed = { col: number; cols: number };

/** Side-by-side columns for overlapping segments, one result per input in input order. Segments that touch do not overlap. */
export function layout(segs: Seg[]): Placed[] {
  const out: Placed[] = segs.map(() => ({ col: 0, cols: 1 }));
  const order = segs.map((_, i) => i).sort((a, b) => segs[a]!.start - segs[b]!.start || segs[b]!.end - segs[a]!.end);
  let cluster: number[] = [];
  let ends: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const i of cluster) out[i]!.cols = ends.length;
    cluster = [];
    ends = [];
  };
  for (const i of order) {
    const s = segs[i]!;
    if (s.start >= clusterEnd) flush();
    const end = Math.max(s.end, s.start + SNAP); // a short event still takes a visible row
    let col = ends.findIndex((e) => e <= s.start);
    if (col < 0) col = ends.length;
    ends[col] = end;
    out[i]!.col = col;
    cluster.push(i);
    clusterEnd = Math.max(clusterEnd, end);
  }
  flush();
  return out;
}

// ---- items ------------------------------------------------------------------------------------------------------

export type Item = {
  /** Unique and stable across refreshes while the block stays where it is. */
  key: string;
  /** Calendar event id; missing on a planned block that is not on the calendar yet. */
  id?: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  coding: boolean;
  pinned: boolean;
  /** Anvil planned it but there is no calendar event yet. */
  planned: boolean;
  /** Drag, resize and the keyboard may change it. */
  editable: boolean;
  declined: boolean;
  /** The plan block behind a coding item (account, model, kind). */
  block?: Block;
  event?: Slim;
};

const isCoding = (e: Slim) => !e.allDay && !!e.description?.includes(BLOCK_MARKER);
const sameBlock = (e: Slim, b: Block) => e.title === b.title && Math.abs(at(e.start).getTime() - b.start) <= SNAP && Math.abs(at(e.end).getTime() - b.end) <= SNAP;

/**
 * Google events plus coding blocks as one list. A plan block that already has a calendar event (matched by pinned event id,
 * else by title and time like the server's sync) shows once, as that event; the rest show as planned blocks.
 * `canEdit` is false while the calendar is signed out or unreachable.
 */
export function buildItems(events: Slim[], blocks: Block[], pinned: readonly string[], canEdit: boolean): Item[] {
  const items: Item[] = [];
  const mine = events.filter(isCoding);
  const pins = new Set(pinned);
  const claimed = new Set<string>();
  for (const e of events) {
    if (isCoding(e)) continue;
    items.push({
      key: `e:${e.id}`,
      id: e.id,
      title: e.title,
      start: at(e.start).getTime(),
      end: at(e.end).getTime(),
      allDay: e.allDay,
      coding: false,
      pinned: false,
      planned: false,
      // Invitations belong to someone else's calendar: Google refuses a move unless the guest may edit, so they open, not drag.
      editable: canEdit && !e.allDay && !e.canRsvp && e.eventType === "DEFAULT",
      declined: e.selfResponse === "declined",
      event: e,
    });
  }
  const eventItem = (e: Slim, block?: Block): Item => ({
    key: `e:${e.id}`,
    id: e.id,
    title: e.title,
    start: at(e.start).getTime(),
    end: at(e.end).getTime(),
    allDay: false,
    coding: true,
    pinned: pins.has(e.id) || !!block?.pinned,
    planned: false,
    editable: canEdit,
    declined: false,
    ...(block && { block }),
    event: e,
  });
  for (const b of blocks) {
    const e = (b.eventId ? mine.find((x) => x.id === b.eventId) : undefined) ?? mine.find((x) => !claimed.has(x.id) && sameBlock(x, b));
    if (e) {
      claimed.add(e.id);
      items.push(eventItem(e, b));
      continue;
    }
    items.push({
      key: `p:${b.email}|${b.start}|${b.kind}`,
      title: b.title,
      start: b.start,
      end: b.end,
      allDay: false,
      coding: true,
      pinned: !!b.pinned,
      planned: true,
      // A pinned block whose event is missing from the list is out of range or deleted: moving it would duplicate it.
      editable: canEdit && !b.eventId,
      declined: false,
      block: b,
    });
  }
  for (const e of mine) if (!claimed.has(e.id)) items.push(eventItem(e));
  return items;
}

/** `items` with the optimistic `edits` (by key) applied. */
export function withEdits(items: Item[], edits: ReadonlyMap<string, Seg>): Item[] {
  return edits.size ? items.map((i) => (edits.has(i.key) ? { ...i, ...edits.get(i.key)! } : i)) : items;
}

/** Coding titles are "Code · name · Model" or "Leftover · name · 40% left": show "Coding" plus the rest. */
export function codingText(title: string): string {
  const parts = title.split(" · ");
  return parts[0] === "Code" ? parts.slice(1).join(" · ") : title;
}
