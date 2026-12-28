// Pure date helpers shared by the view, the Home card and the tests. Browser-local time throughout.
import type { Slim } from "./types";

/** Description marker on the coding blocks Anvil writes to the primary calendar (server/coding.ts). */
export const BLOCK_MARKER = "anvil:coding-block";

const p2 = (n: number) => String(n).padStart(2, "0");

export const dayKey = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/** Local time without offset or Z: the format gwscli takes. */
export const localIso = (d: Date) => `${dayKey(d)}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

/** An event bound as a Date. All-day values are plain dates, so they are parsed as local midnight (not UTC). */
export const at = (s: string) => (s.length === 10 ? new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) : new Date(s));

/** Display time, 12-hour: "2:30 PM". */
export const hm = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** Form value, 24-hour "14:30": what `new Date(\`${day}T${time}\`)` parses. */
export const hm24 = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

/** "2:30–3:00 PM", or "11:30 AM–12:30 PM" when the halves differ. */
export const span = (s: Date, e: Date) => {
  const a = hm(s);
  const b = hm(e);
  return `${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a}\u2013${b}`;
};

export const range = (e: Slim) => (e.allDay ? "All day" : span(at(e.start), at(e.end)));

export type Day = { key: string; label: string; events: Slim[] };

/** Agenda days from today on. An event spanning days appears on each of them; days before today are dropped. */
export function groupByDay(events: Slim[], now: Date): Day[] {
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const days = new Map<string, Day>();
  for (const e of events) {
    const s = at(e.start);
    const last = Math.max(at(e.end).getTime() - 1, s.getTime());
    for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()), i = 0; d.getTime() <= last && i < 31; d.setDate(d.getDate() + 1), i++) {
      const key = dayKey(d);
      if (key < today) continue;
      const label = key === today ? "Today" : key === tomorrow ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
      (days.get(key) ?? days.set(key, { key, label, events: [] }).get(key)!).events.push(e);
    }
  }
  const order = (e: Slim) => (e.allDay ? 0 : at(e.start).getTime());
  return [...days.values()].sort((a, b) => a.key.localeCompare(b.key)).map((d) => ({ ...d, events: d.events.sort((a, b) => order(a) - order(b)) }));
}
