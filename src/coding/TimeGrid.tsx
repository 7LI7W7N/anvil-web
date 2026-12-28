// The planner's time grid: hour gutter, one column per day, 15 minute snapping, drag to create / move / resize.
// Pointer events cover mouse, pen and touch. On touch a drag starts only after a 300 ms press, so plain scrolling still works.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Pin } from "lucide-react";
import TimeWheel from "../components/reactbits/TimeWheel/TimeWheel";
import { span } from "../calendar/lib";
import { usePalette } from "../shell/colors";
import { haptic } from "../lib/haptics";
import { addDays, clip, codingText, HOUR, layout, moved, nudged, resized, selection, startOfDay, type Item, type Seg } from "./grid";

const HOUR_PX = 56;
const GUTTER = 48;
const BODY_H = 24 * HOUR_PX;
const LONG_PRESS = 300;
const KEY_COMMIT = 700;
const FORM_W = 288;
const FORM_H = 236;

const y = (ms: number, dayStart: number) => ((ms - dayStart) / HOUR) * HOUR_PX;
const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric" });
const weekday = (ms: number) => new Date(ms).toLocaleDateString("en-US", { weekday: "short" });
const when = (s: Seg) => `${weekday(s.start)} ${span(new Date(s.start), new Date(s.end))}`;

type Preview = { key: string; seg: Seg };
type Gesture = {
  id: number;
  x: number;
  y: number;
  touch: boolean;
  active: boolean;
  kind: "create" | "move" | "resize" | "open";
  item?: Item;
  /** Pointer time at press (move) or the press itself (create). */
  grab: number;
  /** Column of the press. */
  col: number;
  timer?: number;
};
type Pop = { seg: Seg; left: number; top: number; width: number };

export type TimeGridProps = {
  /** Local midnights, one per column. */
  days: number[];
  /** Timed and all-day items, optimistic edits already applied. */
  items: Item[];
  now: number;
  /** No creating: the calendar is signed out or unreachable. */
  readOnly: boolean;
  onOpen: (item: Item) => void;
  /** An item was moved or resized (snapped, at least 15 minutes). */
  onChange: (item: Item, to: Seg) => void;
  onCreate: (seg: Seg, title: string, meet: boolean) => void;
};

const TONE = {
  event: "border-l-2 border-heat-4 bg-heat-2 text-heading hover:bg-heat-3",
  coding: "bg-accent text-on-accent hover:bg-accent-hover",
  planned: "border border-dashed border-accent bg-accent/20 text-accent-soft hover:bg-accent/30",
  declined: "border border-line text-faint line-through",
} as const;

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
/** Same local day as `day` (a midnight), at "HH:MM". */
const onDay = (day: number, t: string) => {
  const [h, m] = t.split(":").map(Number);
  return new Date(day).setHours(h ?? 0, m ?? 0, 0, 0);
};

function CreateForm({ seg, left, top, width, onSave, onCancel }: Pop & { onSave: (seg: Seg, title: string, meet: boolean) => void; onCancel: () => void }) {
  const pal = usePalette();
  const day = startOfDay(seg.start);
  const [from, setFrom] = useState(hhmm(seg.start));
  const [to, setTo] = useState(seg.end > addDays(day, 1) - 1 ? "23:59" : hhmm(seg.end));
  const start = onDay(day, from);
  const end = Math.max(onDay(day, to), start + 15 * 60_000);
  const wheel = { format: "12h", minuteStep: 15, width: Math.min(132, Math.floor((width - 24) / 2)), rowHeight: 28, visibleRows: 3, fontSize: 15, radius: 0, surfaceColor: pal.bg, selectionColor: pal.highlight, inkColor: pal.glide.textColor } as const;
  const [title, setTitle] = useState("");
  const [meet, setMeet] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  // Block body on purpose: an effect must return a cleanup function or nothing, never scrollIntoView's return value.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const ok = title.trim().length > 0;
  return (
    <form
      ref={ref}
      aria-label="New event"
      className="glass absolute z-30 flex flex-col gap-2 p-2"
      style={{ left, top, width }}
      onPointerDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSave({ start, end }, title.trim(), meet);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <input autoFocus aria-label="Event title" placeholder="Add title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className="field cursor-target w-full text-[16px] sm:text-sm pointer-coarse:h-11" />
      <div className="t-meta font-mono">{when({ start, end })}</div>
      <div className="flex justify-between gap-2">
        <TimeWheel {...wheel} ariaLabel="Start time" value={from} onChange={setFrom} />
        <TimeWheel {...wheel} ariaLabel="End time" value={to} onChange={setTo} />
      </div>
      <div className="flex items-center gap-2">
        <button type="button" aria-pressed={meet} className={`ghost cursor-target h-8 px-2.5 pointer-coarse:h-11 ${meet ? "text-accent-soft" : ""}`} onClick={() => setMeet(!meet)}>
          Meet link
        </button>
        <span className="flex-1" />
        <button type="button" className="ghost cursor-target h-8 px-2.5 pointer-coarse:h-11" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={!ok} className="cta cursor-target h-8 px-3 pointer-coarse:h-11">
          Save
        </button>
      </div>
    </form>
  );
}

export function TimeGrid({ days, items, now, readOnly, onOpen, onChange, onCreate }: TimeGridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const g = useRef<Gesture | null>(null);
  const last = useRef<Preview | null>(null);
  const kb = useRef<{ item: Item; seg: Seg; timer: number } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pop, setPop] = useState<Pop | null>(null);

  const show = (p: Preview | null) => {
    last.current = p;
    setPreview(p);
  };

  // First paint and every view switch: "now" (or 7:00 at night) sits a third of the way down the viewport.
  // Re-applied next frame because the scroller may not have its final height yet.
  const dayCount = days.length;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const place = () => {
      const t = Date.now();
      const h = (t - startOfDay(t)) / HOUR;
      el.scrollTop = Math.max(0, (h >= 6 && h < 23 ? h : 7) * HOUR_PX - el.clientHeight / 3);
    };
    place();
    const f = requestAnimationFrame(place);
    return () => cancelAnimationFrame(f);
  }, [dayCount]);

  // A touch drag must not scroll the page: once armed, swallow touchmove (listener has to be non-passive).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const stop = (e: TouchEvent) => {
      if (g.current?.active) e.preventDefault();
    };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, []);

  const cancel = () => {
    clearTimeout(g.current?.timer);
    g.current = null;
    clearTimeout(kb.current?.timer);
    kb.current = null;
    show(null);
  };

  // Esc abandons a drag or a keyboard nudge before anything is sent.
  const dragging = preview !== null;
  useEffect(() => {
    if (!dragging) return;
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && cancel();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [dragging]);

  const shown = items.map((i) => (preview?.key === i.key ? { ...i, ...preview.seg } : i));
  const byKey = new Map(shown.map((i) => [i.key, i]));
  const allDay = shown.filter((i) => i.allDay);

  const pointAt = (e: { clientX: number; clientY: number }) => {
    const r = body.current!.getBoundingClientRect();
    const w = (r.width - GUTTER) / days.length;
    const col = Math.min(days.length - 1, Math.max(0, Math.floor((e.clientX - r.left - GUTTER) / w)));
    const ms = (Math.min(BODY_H, Math.max(0, e.clientY - r.top)) / HOUR_PX) * HOUR;
    return { col, ms, t: days[col]! + ms };
  };

  const compute = (gg: Gesture, t: number, ms: number): Preview | null => {
    if (gg.kind === "create") return { key: "new", seg: selection(gg.grab, days[gg.col]! + ms, days[gg.col]!) };
    if (!gg.item) return null;
    const orig = { start: gg.item.start, end: gg.item.end };
    return { key: gg.item.key, seg: gg.kind === "move" ? moved(orig, gg.grab, t) : resized(orig, t) };
  };

  const begin = (gg: Gesture) => {
    if (g.current !== gg) return;
    gg.active = true;
    try {
      body.current?.setPointerCapture(gg.id);
    } catch {
      // the pointer is already gone: the up/cancel event will clean up
    }
    haptic("tap");
    show(gg.kind === "create" ? { key: "new", seg: selection(gg.grab, gg.grab, days[gg.col]!) } : gg.item ? { key: gg.item.key, seg: { start: gg.item.start, end: gg.item.end } } : null);
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (g.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (pop) return setPop(null);
    const el = e.target as HTMLElement;
    const key = el.closest<HTMLElement>("[data-key]")?.dataset.key;
    const item = key ? byKey.get(key) : undefined;
    if (!item && readOnly) return;
    const p = pointAt(e);
    const touch = e.pointerType === "touch";
    const kind = !item ? "create" : !item.editable ? "open" : el.closest("[data-resize]") ? "resize" : "move";
    const gg: Gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, touch, active: false, kind, ...(item && { item }), grab: p.t, col: p.col };
    g.current = gg;
    if (touch && kind !== "open") gg.timer = window.setTimeout(() => begin(gg), LONG_PRESS);
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const gg = g.current;
    if (!gg || e.pointerId !== gg.id) return;
    if (!gg.active) {
      if (Math.hypot(e.clientX - gg.x, e.clientY - gg.y) < (gg.touch ? 10 : 4)) return;
      if (gg.touch || gg.kind === "open") return cancel(); // the finger is scrolling, or there is nothing to drag
      begin(gg);
    }
    const s = scroller.current;
    if (s) {
      const r = s.getBoundingClientRect();
      if (e.clientY < r.top + 64) s.scrollTop -= 12;
      else if (e.clientY > r.bottom - 32) s.scrollTop += 12;
    }
    const p = pointAt(e);
    show(compute(gg, p.t, p.ms));
  };

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const gg = g.current;
    if (!gg || e.pointerId !== gg.id) return;
    clearTimeout(gg.timer);
    g.current = null;
    const end = last.current;
    show(null);
    if (!gg.active) {
      if (gg.item) onOpen(gg.item);
      else if (!gg.touch) {
        // A plain click on empty space proposes an hour.
        const start = selection(gg.grab, gg.grab, days[gg.col]!).start;
        openForm({ start, end: Math.min(start + HOUR, addDays(days[gg.col]!, 1)) }, gg.col);
      }
      return;
    }
    if (!end) return;
    if (gg.kind === "create") openForm(end.seg, gg.col);
    else if (gg.item && (end.seg.start !== gg.item.start || end.seg.end !== gg.item.end)) onChange(gg.item, end.seg);
  };

  const openForm = (seg: Seg, col: number) => {
    const w = body.current?.clientWidth ?? 0;
    const fw = Math.min(FORM_W, w - 8);
    const x = GUTTER + (col * (w - GUTTER)) / days.length;
    const below = y(seg.end, days[col]!) + 4;
    setPop({
      seg,
      width: fw,
      left: Math.max(4, Math.min(x, w - fw - 4)),
      top: below + FORM_H > BODY_H ? Math.max(0, y(seg.start, days[col]!) - FORM_H - 4) : below,
    });
  };

  const flush = () => {
    const k = kb.current;
    if (!k) return;
    clearTimeout(k.timer);
    kb.current = null;
    show(null);
    onChange(k.item, k.seg);
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>, item: Item) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      flush();
      return onOpen(item);
    }
    if (!item.editable || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    if (kb.current && kb.current.item.key !== item.key) flush();
    const seg = nudged(kb.current ? kb.current.seg : item, e.key === "ArrowUp" ? -1 : 1, e.shiftKey);
    clearTimeout(kb.current?.timer);
    kb.current = { item, seg, timer: window.setTimeout(flush, KEY_COMMIT) };
    show({ key: item.key, seg });
  };

  const today = startOfDay(now);
  const cols = { gridTemplateColumns: `${GUTTER}px repeat(${days.length}, minmax(var(--col-min, 0px), 1fr))` };
  // On touch screens a day column keeps room for two side-by-side 44 px blocks; a week then scrolls sideways inside the grid.
  const minW = { minWidth: `calc(${GUTTER}px + ${days.length} * var(--col-min, 0px))` };

  return (
    <div ref={scroller} className="min-h-0 flex-1 scroll-pt-20 scroll-pb-4 overflow-x-auto overflow-y-auto overscroll-contain border-t border-line pointer-coarse:[--col-min:92px]">
      <div className="sticky top-0 z-40 border-b border-line bg-surface" style={minW}>
        <div className="grid" style={cols}>
          <span />
          {days.map((d) => (
            <div key={d} className={`t-meta truncate px-1.5 py-1.5 text-center ${d === today ? "font-semibold text-accent-soft" : ""}`}>
              {new Date(d).toLocaleDateString("en-US", days.length === 1 ? { weekday: "long", month: "short", day: "numeric" } : { weekday: "short", day: "numeric" })}
            </div>
          ))}
        </div>
        {allDay.length ? (
          <div className="grid border-t border-line" style={cols}>
            <span className="t-meta self-center pr-1 text-right text-[10px]">all day</span>
            {days.map((d) => (
              <div key={d} className="flex min-w-0 flex-col gap-0.5 border-l border-line p-0.5">
                {allDay
                  .filter((i) => clip(i, d))
                  .map((i) => (
                    <button key={i.key} type="button" className={`cursor-target t-meta truncate px-1.5 py-0.5 text-left text-[11px] pointer-coarse:min-h-11 ${i.declined ? TONE.declined : TONE.event}`} onClick={() => onOpen(i)}>
                      {i.title}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div
        ref={body}
        role="group"
        aria-label="Time grid, 15 minute steps"
        className="relative cursor-crosshair select-none [-webkit-touch-callout:none]"
        style={{ height: BODY_H, ...minW }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onContextMenu={(e) => g.current && e.preventDefault()}
      >
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} className="pointer-events-none absolute inset-x-0" style={{ top: h * HOUR_PX }}>
            {h > 0 ? <span className="t-meta absolute -top-2 w-11 pr-1.5 text-right text-[10px]">{hourLabel(h)}</span> : null}
            <div className="absolute inset-x-0 left-12 border-t border-line" />
          </div>
        ))}
        <div className="absolute inset-y-0 right-0 left-12 flex">
          {days.map((d) => {
            const segs = shown.flatMap((item) => {
              const s = item.allDay ? null : clip(item, d);
              return s ? [{ item, s }] : [];
            });
            const placed = layout(segs.map((x) => x.s));
            const sel = preview?.key === "new" ? clip(preview.seg, d) : pop ? clip(pop.seg, d) : null;
            return (
              <div key={d} className={`relative min-w-0 flex-1 border-l border-line ${d === today ? "bg-accent/5" : ""}`} style={{ minWidth: "var(--col-min, 0px)" }}>
                {segs.map(({ item, s }, i) => {
                  const { col, cols: n } = placed[i]!;
                  const top = y(s.start, d) + 1;
                  const height = Math.max(y(s.end, d) - y(s.start, d) - 2, 13);
                  const live = preview?.key === item.key;
                  const tone = item.declined ? TONE.declined : item.coding ? (item.planned ? TONE.planned : TONE.coding) : TONE.event;
                  const tail = item.coding ? codingText(item.title) : "";
                  const label = `${item.coding ? `Coding ${tail}` : item.title}, ${when(item)}${item.pinned ? ", pinned" : item.planned ? ", planned" : ""}`;
                  return (
                    <div
                      key={item.key}
                      data-key={item.key}
                      role="button"
                      tabIndex={0}
                      aria-label={label}
                      title={label}
                      onKeyDown={(e) => keys(e, item)}
                      onBlur={flush}
                      className={`group absolute ${live ? "z-20" : ""} ${height < 44 ? "pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:h-11 pointer-coarse:before:-translate-y-1/2 pointer-coarse:before:content-['']" : ""}`}
                      style={{ top, height, left: `calc(${(col / n) * 100}% + 1px)`, width: `calc(${100 / n}% - 2px)` }}
                    >
                      <div className={`relative h-full overflow-hidden px-1.5 py-px text-[11px] leading-[13px] ${tone} ${item.editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} ${live ? "ring-2 ring-heading" : ""} ${item.end <= now && !live ? "opacity-70" : ""}`}>
                        {item.coding ? (
                          <span className="relative z-[2] block truncate">
                            <span className="font-semibold">Coding</span> {tail}
                          </span>
                        ) : (
                          <span className="relative z-[2] block truncate font-medium">{item.title}</span>
                        )}
                        {height >= 30 ? <span className="relative z-[2] block truncate opacity-80">{span(new Date(item.start), new Date(item.end))}</span> : null}
                        {item.pinned ? <Pin size={11} aria-hidden="true" className="absolute top-0.5 right-0.5" /> : null}
                        {item.editable && s.end === item.end ? (
                          <div data-resize className="absolute inset-x-0 bottom-0 flex h-2 cursor-ns-resize items-end justify-center pointer-coarse:h-4">
                            <span className="mb-px h-0.5 w-5 bg-current opacity-0 group-hover:opacity-50 group-focus-visible:opacity-50 pointer-coarse:opacity-40" />
                          </div>
                        ) : null}
                      </div>
                      {live ? (
                        <span className="t-meta absolute left-0 z-30 border border-line bg-raised px-1.5 py-0.5 font-mono whitespace-nowrap text-fg" style={top < 28 ? { top: "100%", marginTop: 2 } : { bottom: "100%", marginBottom: 2 }}>
                          {when(item)}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
                {sel ? (
                  <div className="pointer-events-none absolute inset-x-0.5 z-10 border border-accent bg-accent/25" style={{ top: y(sel.start, d), height: Math.max(y(sel.end, d) - y(sel.start, d), 13) }}>
                    {preview?.key === "new" ? <span className="t-meta absolute -top-6 left-0 z-30 border border-line bg-raised px-1.5 py-0.5 font-mono whitespace-nowrap text-fg">{when(preview.seg)}</span> : null}
                  </div>
                ) : null}
                {d === today ? (
                  <>
                    {/* Layers: block fill (auto) < now line (1) < event text (2) < marker (3). Event wrappers carry no z-index, so their text can sit above the line. */}
                    <div aria-hidden className="pointer-events-none absolute inset-x-0 z-[1] h-0.5 bg-err" style={{ top: y(now, d) }} />
                    <span aria-hidden className="pointer-events-none pix-s pix-cell absolute -left-1 z-[3] bg-err" style={{ top: y(now, d) - 3 }} />
                  </>
                ) : null}
              </div>
            );
          })}
        </div>
        {pop ? (
          <CreateForm
            {...pop}
            onCancel={() => setPop(null)}
            onSave={(seg, title, meet) => {
              onCreate(seg, title, meet);
              setPop(null);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
