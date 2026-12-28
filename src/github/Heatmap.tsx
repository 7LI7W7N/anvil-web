import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { colsIn, gapOf, LEAD, pitchOf, PixelLegend, PX, spanOf } from "../shell/pixel";
import type { Day } from "./data";

const HEAT = ["var(--color-heat-0)", "var(--color-heat-1)", "var(--color-heat-2)", "var(--color-heat-3)", "var(--color-heat-4)"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const parse = (d: string) => new Date(`${d}T00:00:00`);
const row = (d: Day) => parse(d.date).getDay();

const today = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
};

/** Maps a count to a heat level: 0 for none, nonzero counts split into quartiles of the given counts. */
export function levels(counts: number[]): (count: number) => 0 | 1 | 2 | 3 | 4 {
  const sorted = counts.filter((c) => c > 0).sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0;
  const [q1, q2, q3] = [at(0.25), at(0.5), at(0.75)];
  return (count) => (count <= 0 ? 0 : count <= q1 ? 1 : count <= q2 ? 2 : count <= q3 ? 3 : 4);
}

/**
 * Year heatmap on the pixel grid (src/shell/pixel.tsx): square cells, gap = cell / 4, the shared LEAD label gutter so the
 * first column lines up with every other chart, month row of 1 pitch (M) or 2 (S). `fit` picks the largest cell (M, else
 * S) that holds every week, left-aligned; when even S cannot hold them all it keeps only the latest weeks. Without `fit`
 * it draws M cells and scrolls.
 */
export function Heatmap({ weeks: allWeeks, labels = true, unit = "contribution", fit = false }: { weeks: Day[][]; labels?: boolean; unit?: string; fit?: boolean }) {
  // Cells use the theme tokens (--color-heat-0..4), so this grid follows data-theme exactly like every other grid.
  const wrap = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [focus, setFocus] = useState<[number, number] | null>(null);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!fit || !el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  let cell: number = PX.m;
  let weeks = allWeeks;
  if (fit && width > 0 && allWeeks.length > 0) {
    const room = width - (labels ? LEAD : 0);
    const whole = [PX.m, PX.s].find((c) => colsIn(room, c) >= allWeeks.length);
    cell = whole ?? PX.s;
    if (!whole) weeks = allWeeks.slice(-Math.max(1, colsIn(room, PX.s)));
  }
  const gap = gapOf(cell);
  const step = pitchOf(cell);
  const lead = labels ? LEAD : 0;
  const top = labels ? Math.ceil(14 / step) * step : 0;
  const gridWidth = lead + spanOf(weeks.length, cell);

  // Latest weeks visible by default (scrolling mode only).
  useEffect(() => {
    const el = scroller.current;
    if (el && !fit) el.scrollLeft = el.scrollWidth;
  }, [allWeeks, fit]);

  // A month label sits on the first week column that contains the 1st of that month, at least 28 px from the previous one.
  const minApart = Math.ceil(28 / step);
  const months: { wi: number; label: string }[] = [];
  weeks.forEach((w, wi) => {
    const first = w.find((d) => d.date.endsWith("-01"));
    if (!first) return;
    if (months.length && wi - (months[months.length - 1]?.wi ?? 0) < minApart) return;
    months.push({ wi, label: MONTHS[Number(first.date.slice(5, 7)) - 1] ?? "" });
  });

  const now = today();
  const active = hover ?? focus;
  const activeDay = active ? weeks[active[0]]?.find((d) => row(d) === active[1]) : undefined;

  const onKey = (e: KeyboardEvent) => {
    const [wi, di] = focus ?? [weeks.length - 1, 0];
    let nw = wi;
    let nd = di;
    if (e.key === "ArrowRight") nw++;
    else if (e.key === "ArrowLeft") nw--;
    else if (e.key === "ArrowDown") nd++;
    else if (e.key === "ArrowUp") nd--;
    else return;
    e.preventDefault();
    nw = Math.min(weeks.length - 1, Math.max(0, nw));
    nd = Math.min(6, Math.max(0, nd));
    if (!weeks[nw]?.some((d) => row(d) === nd)) return;
    setFocus([nw, nd]);
    if (!fit) scroller.current?.scrollTo({ left: Math.max(0, lead + nw * step - 120) });
  };

  const tipShift = active ? (active[0] < 4 ? "0" : active[0] > weeks.length - 5 ? "-100%" : "-50%") : "0";
  const tipLeft = active ? lead + active[0] * step + (active[0] < 4 ? 0 : active[0] > weeks.length - 5 ? cell : cell / 2) : 0;
  const count = activeDay?.count ?? 0;

  return (
    <div ref={wrap} className="w-full" onMouseLeave={() => setHover(null)}>
      <div style={fit ? { width: gridWidth } : undefined}>
        {/* Fit mode never overflows, so nothing clips the today ring; scroll mode leaves 2 px for its right edge. */}
        <div ref={scroller} className={fit ? undefined : "overflow-x-auto pr-0.5 pb-1"}>
          <div
            role="application"
            tabIndex={0}
            aria-label="Heatmap. Use arrow keys to read each day."
            className="relative cursor-target"
            style={{ width: gridWidth, height: top + spanOf(7, cell) }}
            onKeyDown={onKey}
            onFocus={() => setFocus((f) => f ?? [weeks.length - 1, 0])}
            onBlur={() => setFocus(null)}
          >
            {labels &&
              months.map((m) => (
                <span key={m.wi} className="absolute top-0 flex items-end text-[11px] leading-none text-faint" style={{ left: lead + m.wi * step, height: top - gap }}>
                  {m.label}
                </span>
              ))}
            {labels &&
              [1, 3, 5].map((d) => (
                <span key={d} className="absolute left-0 flex items-center justify-end text-[11px] leading-none text-faint" style={{ top: top + d * step, height: cell, width: lead - gap, paddingRight: gap }}>
                  {DAYS[d]}
                </span>
              ))}
            {active ? <div aria-hidden className="pointer-events-none absolute bg-fg/5" style={{ left: lead + active[0] * step - gap / 2, width: step, top, height: spanOf(7, cell) }} /> : null}
            <div className="absolute grid" style={{ left: lead, top, gridTemplateRows: `repeat(7, ${cell}px)`, gridAutoColumns: `${cell}px`, gap }}>
              {weeks.map((w, wi) =>
                w.map((d) => {
                  const isActive = active?.[0] === wi && active[1] === row(d);
                  return (
                    <div
                      key={d.date}
                      aria-hidden
                      onMouseEnter={() => setHover([wi, row(d)])}
                      style={{
                        gridColumn: wi + 1,
                        gridRow: row(d) + 1,
                        background: HEAT[d.level] ?? HEAT[0],
                        outline: isActive ? `1px solid ${HEAT[4]}` : d.date === now ? "1px solid var(--color-heat-now)" : undefined,
                        outlineOffset: d.date === now && !isActive ? 1 : undefined,
                      }}
                    />
                  );
                }),
              )}
            </div>
            {activeDay && active ? (
              <div
                role="status"
                className="pointer-events-none absolute z-10 whitespace-nowrap border border-line bg-raised px-2 py-1 text-[11px] leading-none tabular-nums text-fg"
                style={{
                  left: tipLeft,
                  top: top + (active[1] < 2 ? (active[1] + 1) * step + 2 : active[1] * step - 6),
                  transform: `translate(${tipShift}, ${active[1] < 2 ? "0" : "-100%"})`,
                }}
              >
                {count} {unit}
                {count === 1 ? "" : "s"} · {parse(activeDay.date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
              </div>
            ) : null}
          </div>
        </div>
        <div className="mt-2 flex justify-end">
          <PixelLegend swatches={HEAT.map((background) => ({ style: { background } }))} />
        </div>
      </div>
    </div>
  );
}
