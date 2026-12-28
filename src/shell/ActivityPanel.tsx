import { useState } from "react";
import { CalendarDays, Flame, MessagesSquare, Users, type LucideIcon } from "lucide-react";
import { hm } from "../calendar/lib";
import { api } from "../lib/api";
import type { Activity } from "../lib/protocol";
import { usePolled } from "../lib/polled";
import { Heatmap, levels } from "../github/Heatmap";
import type { Day } from "../github/data";
import { cellVars, colsIn, fitCell, LEAD, PixelLegend, PX, useWidth } from "./pixel";

const HOUR_MS = 3_600_000;
const ALERT_AT = 0.85;
const HEAT = ["bg-heat-0", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4"] as const;
/** Monday first; values are `Date.getDay()` rows of `Activity.weekHour`. */
const WEEK_ROWS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
] as const;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

const p2 = (n: number) => String(n).padStart(2, "0");
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const parseDay = (date: string) => new Date(`${date}T00:00:00`);
const dayLabel = (date: string) => parseDay(date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric" });
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const maxOf = (xs: number[]) => xs.reduce((a, b) => Math.max(a, b), 0);

const Unavailable = ({ error }: { error: string }) => <p className="t-meta m-0">Activity unavailable: {error}</p>;

// ---- pixel columns --------------------------------------------------------------------------------------------

type Col = { key: string; value: number; tone?: "now" | "alert" };

const cellTone = (on: boolean, top: boolean, hot: boolean, tone?: Col["tone"]) =>
  !on ? (hot ? "bg-heat-1" : "bg-heat-0") : tone === "alert" ? "bg-heat-alert" : tone === "now" ? "bg-heat-now" : hot ? "bg-heat-4" : top ? "bg-heat-3" : "bg-heat-2";

/** One-line hover label above its parent (which must be `relative`); `at` (0..1) shifts it so it stays inside the card at either edge. */
const Tip = ({ at, children }: { at: number; children: React.ReactNode }) => (
  <span
    className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 whitespace-nowrap border border-line bg-raised px-2 py-0.5 text-[11px] leading-4 tabular-nums text-fg"
    style={{ transform: `translateX(-${at * 100}%)` }}
  >
    {children}
  </span>
);

/** Columns of stacked square cells scaled to the tallest column. Every cell is `cell` px (a pixel-grid size) with a cell / 4 gap, in both directions. */
function PixelBars({ cols, rows, cell, hot, onHot, tip }: { cols: Col[]; rows: number; cell: number; hot?: number | null; onHot?: (i: number | null) => void; tip?: () => React.ReactNode }) {
  const max = maxOf(cols.map((c) => c.value));
  return (
    <div
      aria-hidden
      className="pix-fit grid gap-x-(--gap)"
      style={{ ...cellVars(cell), gridTemplateColumns: `repeat(${cols.length}, var(--cell))` }}
      onPointerLeave={onHot && ((e) => e.pointerType === "mouse" && onHot(null))}
    >
      {cols.map((c, i) => {
        const filled = c.value > 0 && max > 0 ? Math.max(1, Math.round((c.value / max) * rows)) : 0;
        return (
          <div
            key={c.key}
            className="relative flex flex-col-reverse gap-(--gap)"
            onPointerEnter={onHot && ((e) => e.pointerType === "mouse" && onHot(i))}
            onClick={onHot && (() => onHot(i))}
          >
            {hot === i && tip ? <Tip at={cols.length > 1 ? i / (cols.length - 1) : 0}>{tip()}</Tip> : null}
            {Array.from({ length: rows }, (_, r) => (
              <span key={`${c.key}-${r}`} className={`pix-cell ${cellTone(r < filled, r === filled - 1, hot === i, c.tone)}`} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** KPI sparkbar: 5 rows of S cells with a text summary for assistive tech. Keeps the latest columns that fit the card, never a smaller cell. */
function Spark({ cols, label }: { cols: Col[]; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  return (
    <div ref={ref} role="img" aria-label={label} className="mt-auto pt-2">
      <PixelBars cols={width ? cols.slice(-Math.max(1, colsIn(width, PX.s))) : cols} rows={5} cell={PX.s} />
    </div>
  );
}

// ---- KPI row --------------------------------------------------------------------------------------------------

/** Card rows sit on the 4 px unit: label 16, value 32, sub 16, 8 between, then the sparkbar (5 S rows = 48). */
function Kpi({ icon: Icon, label, value, unit, sub, children }: { icon: LucideIcon; label: string; value: string; unit?: string; sub: string; children: React.ReactNode }) {
  return (
    <section className="glass flex min-w-0 snap-start flex-col gap-2 p-4 sm:p-5 max-sm:w-[85%] max-sm:shrink-0" aria-label={label}>
      <div className="t-meta flex h-4 min-w-0 items-center gap-2 leading-4">
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 truncate" title={label}>{label}</span>
      </div>
      <div className="flex h-8 items-baseline gap-2">
        <span className="text-[26px] font-semibold leading-8 tabular-nums text-heading">{value}</span>
        {unit ? <span className="t-meta leading-4">{unit}</span> : null}
      </div>
      <p className="t-meta m-0 h-4 truncate leading-4" title={sub}>{sub}</p>
      {children}
    </section>
  );
}

const vs = (now: number, before: number, than: string) => (now === before ? `same as ${than}` : `${now > before ? "+" : "−"}${Math.abs(now - before)} vs ${than}`);

export function ActivityKpis() {
  const act = usePolled(api.activity);
  const coding = usePolled(api.coding);
  const a = act.data;
  if (!a) return act.error ? <Unavailable error={act.error} /> : null;

  const counts = a.days.map((d) => d.count);
  const today = counts.at(-1) ?? 0;
  const week = counts.slice(-7);
  const prevWeek = sum(counts.slice(-14, -7));
  const hourNow = new Date(a.generatedAt).getHours();
  // 24 hourly columns would not fit a KPI card at the S cell (238 px), so the day is shown in 12 two-hour bins.
  const bins = Array.from({ length: 12 }, (_, b) => (a.today[2 * b] ?? 0) + (a.today[2 * b + 1] ?? 0));
  const peak = maxOf(bins);
  const peakBin = bins.indexOf(peak);

  const hourCols: Col[] = bins.map((v, b) => ({ key: `h${b}`, value: v, tone: b === Math.floor(hourNow / 2) ? "now" : undefined }));
  const weekCols: Col[] = a.days.slice(-7).map((d, i, all) => ({ key: d.date, value: d.count, tone: i === all.length - 1 ? "now" : undefined }));
  const streakCols: Col[] = a.days.slice(-14).map((d, i, all) => ({ key: d.date, value: d.count, tone: i === all.length - 1 ? "now" : undefined }));

  const plan = coding.data?.plan ?? null;
  const total = Math.max(a.accounts.length, plan ? Object.keys(plan.priority).length : 0, plan?.usableNow.length ?? 0);
  const usable = new Set(plan?.usableNow);
  const accountCols: Col[] = a.accounts.map((acc) => ({ key: acc.email, value: Math.max(acc.weekLeft ?? 0, 6), tone: plan && !usable.has(acc.email) ? "alert" : undefined }));
  const accountSub = !plan ? "planner unavailable" : plan.resumeAt ? `resume at ${hm(new Date(plan.resumeAt))}` : `about ${plan.budgetHours} h left today`;

  return (
    <div
      role="region"
      aria-label="Activity summary"
      tabIndex={0}
      className="flex snap-x snap-mandatory gap-3 overflow-x-auto [scrollbar-width:none] sm:grid sm:grid-cols-2 sm:overflow-visible min-[1200px]:grid-cols-4 [&::-webkit-scrollbar]:hidden"
    >
      <Kpi icon={MessagesSquare} label="Sessions today" value={String(today)} sub={vs(today, counts.at(-2) ?? 0, "yesterday")}>
        <Spark cols={hourCols} label={peak ? `Sessions per 2 hours today. Busiest from ${hourLabel(peakBin * 2)} with ${plural(peak, "session")}.` : "No sessions yet today."} />
      </Kpi>
      <Kpi icon={CalendarDays} label="This week" value={String(sum(week))} sub={vs(sum(week), prevWeek, "last week")}>
        <Spark cols={weekCols} label={`Sessions per day, last 7 days: ${week.join(", ")}.`} />
      </Kpi>
      <Kpi icon={Users} label="Accounts ready" value={plan ? `${plan.usableNow.length}/${total}` : "—"} sub={accountSub}>
        <Spark
          cols={accountCols}
          label={a.accounts.length ? `Weekly capacity left per account: ${a.accounts.map((x) => `${x.email.split("@")[0]} ${x.weekLeft ?? "unknown"}%`).join(", ")}.` : "No account history."}
        />
      </Kpi>
      <Kpi icon={Flame} label="Streak" value={String(a.totals.streak)} unit={a.totals.streak === 1 ? "day" : "days"} sub={`longest in year: ${a.totals.longest}`}>
        <Spark cols={streakCols} label={`Sessions per day, last 14 days: ${a.days.slice(-14).map((d) => d.count).join(", ")}.`} />
      </Kpi>
    </div>
  );
}

// ---- main band ------------------------------------------------------------------------------------------------

const CardHead = ({ title, chip }: { title: string; chip: React.ReactNode }) => (
  <div className="mb-4 flex items-center justify-between gap-3">
    <h2 className="eyebrow m-0 shrink-0">{title}</h2>
    {chip}
  </div>
);

/** Right-hand figures of a chart card. From md up each label / value pair is one baseline-aligned line centred on cell
 *  rows 1, 4 and 7, so the figures share the chart's top and bottom cell edges and its row rhythm. Both charts are 7
 *  rows tall; the figures sit inside the chart's `pix-fit` scope to read --cell and --gap. */
const STAT_ROW = ["md:row-start-1", "md:row-start-4", "md:row-start-7"];
const Stats = ({ items }: { items: { k: string; v: string }[] }) => (
  <dl className="m-0 grid shrink-0 grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-x-4 gap-y-3 md:w-52 md:grid-cols-1 md:grid-rows-[repeat(7,var(--cell))] md:gap-x-0 md:gap-y-(--gap)">
    {items.map(({ k, v }, i) => (
      <div key={k} className={`min-w-0 md:grid md:h-(--cell) md:grid-cols-[minmax(0,1fr)_auto] md:content-center md:items-baseline md:gap-3 ${STAT_ROW[i] ?? ""}`}>
        <dt className="t-meta min-h-4 leading-4 md:h-auto md:min-h-0 md:truncate md:leading-none">{k}</dt>
        <dd className="m-0 min-h-5 text-[14px] leading-5 font-medium tabular-nums text-heading md:h-auto md:min-h-0 md:whitespace-nowrap md:leading-none">{v}</dd>
      </div>
    ))}
  </dl>
);

/** Axis label: 11 px on a 16 px line, the same size in every chart. */
const axis = "text-[11px] leading-4 text-faint tabular-nums";
const GUTTER = `calc(${LEAD}px - var(--gap))`;
/** 7 rows like When you work, so both cards share one chart height; odd, so the middle y-axis tick lands on a cell row. */
const SESSION_ROWS = 7;

function SessionChart({ days }: { days: Activity["days"] }) {
  const [hot, setHot] = useState<number | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  const all = days.slice(-30);
  // Cell size for the full 30 days; when even S does not fit, keep only the latest days that do.
  const cell = width ? fitCell(width, all.length, true) : PX.m;
  const last = all.slice(-Math.max(1, Math.min(all.length, width ? colsIn(width - LEAD, cell) : all.length)));
  const peak = maxOf(last.map((d) => d.count));
  const peakDay = last.find((d) => d.count === peak);
  const total = sum(last.map((d) => d.count));
  const cols: Col[] = last.map((d, i) => ({ key: d.date, value: d.count, tone: i === last.length - 1 ? "now" : undefined }));
  const shown = hot === null ? undefined : last[hot];
  const ticks = peak > 1 ? [peak, Math.round(peak / 2), 0] : peak === 1 ? [1, 0] : [0];

  return (
    <section className="glass min-w-0 p-4 sm:p-5" aria-label="Session activity">
      <CardHead title="Session activity" chip={<span className="t-meta min-w-0 truncate">{plural(total, "session")} · {last.length} days</span>} />
      <div className="pix-fit flex flex-col gap-5 pt-6 md:flex-row md:items-start md:justify-between md:gap-8" style={cellVars(cell)}>
        <div ref={ref} role="img" aria-label={`Sessions per day, last ${last.length} days: ${total} in total${peakDay ? `, busiest ${dayLabel(peakDay.date)} with ${peak}` : ""}.`} className="min-w-0 md:flex-1">
          <div className="grid gap-(--gap)" style={{ gridTemplateColumns: `${GUTTER} auto`, justifyContent: "start" }}>
            <div aria-hidden className={`flex flex-col justify-between pr-(--gap) text-right ${axis}`}>
              {ticks.map((t) => (
                <span key={t} className="flex h-(--cell) items-center justify-end leading-none">
                  {t}
                </span>
              ))}
            </div>
            <PixelBars
              cols={cols}
              rows={SESSION_ROWS}
              cell={cell}
              hot={hot}
              onHot={setHot}
              tip={() => (shown ? <><b className="font-medium">{plural(shown.count, "session")}</b> · {dayLabel(shown.date)}</> : null)}
            />
            <span />
            <div aria-hidden className={`grid gap-x-(--gap) ${axis}`} style={{ gridTemplateColumns: `repeat(${cols.length}, var(--cell))` }}>
              {last.map((d, i) =>
                (last.length - 1 - i) % 7 === 0 ? (
                  <span key={d.date} className="relative h-4">
                    <span className={`absolute whitespace-nowrap ${i === last.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2"}`}>{i === last.length - 1 ? "Today" : parseDay(d.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                  </span>
                ) : (
                  <span key={d.date} />
                ),
              )}
            </div>
          </div>
        </div>
        {total ? <Stats items={[{ k: `Last ${last.length} days`, v: plural(total, "session") }, { k: "Busiest day", v: peakDay ? dayLabel(peakDay.date) : "-" }, { k: "Daily average", v: (total / last.length).toFixed(1) }]} /> : null}
      </div>
    </section>
  );
}

/** Heat ramp by fraction of the 5 h window used; an hour without a snapshot is `null` and is drawn as an empty outline, never as 0 %. */
const loadTone = (v: number | null) => (v === null ? "border border-line" : v >= ALERT_AT ? "bg-heat-alert" : v < 0.25 ? HEAT[1] : v < 0.5 ? HEAT[2] : HEAT[3]);

/** Cell size of a 24 h strip in a column `width` px wide: M when the 24 columns fit (357 px), else S. Strip and hour scale call this on the same column. */
const stripCell = (width: number) => (width ? fitCell(width, 24) : PX.m);

/** Time axis for the 24 h strip, on the strip's own cell columns: `-24h` over the first cell, `-12h` over the 12th, `now` ending on the last. */
export function HourScale() {
  const [ref, width] = useWidth<HTMLDivElement>();
  return (
    <div ref={ref} aria-hidden className={`pix-fit grid h-4 ${axis}`} style={{ ...cellVars(stripCell(width)), gridTemplateColumns: "repeat(24, var(--cell))", columnGap: "var(--gap)" }}>
      <span className="col-span-6 col-start-1 whitespace-nowrap">-24h</span>
      <span className="col-span-6 col-start-12 whitespace-nowrap">-12h</span>
      <span className="col-span-6 col-start-19 text-right whitespace-nowrap">now</span>
    </div>
  );
}

/** One account's 24 hourly 5 h-load cells, oldest first: M (or S) squares on the pixel grid. Hover or tap a cell for its hour. */
export function AccountPills({ email, hours, hoursFrom }: { email: string; hours: (number | null)[]; hoursFrom: number }) {
  const [hot, setHot] = useState<number | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  const name = email.split("@")[0] ?? email;
  const known = hours.filter((v): v is number => v !== null);
  const peak = Math.round(maxOf(known) * 100);
  return (
    <div ref={ref} className="min-w-0">
      <div
        role="img"
        aria-label={`${email}: ${known.length ? `peak 5 hour load ${peak}%` : "no data"} in the last 24 hours, ${24 - known.length} hours without a reading`}
        className="pix-fit grid gap-x-(--gap)"
        style={{ ...cellVars(stripCell(width)), gridTemplateColumns: "repeat(24, var(--cell))" }}
        onPointerLeave={(e) => e.pointerType === "mouse" && setHot(null)}
      >
        {hours.map((v, i) => (
          <span
            key={hoursFrom + i * HOUR_MS}
            className={`pix-cell relative pointer-coarse:before:absolute pointer-coarse:before:-inset-y-2 pointer-coarse:before:inset-x-0 pointer-coarse:before:content-[''] ${loadTone(v)} ${hot === i ? "outline outline-1 outline-fg" : ""}`}
            onPointerEnter={(e) => e.pointerType === "mouse" && setHot(i)}
            onClick={() => setHot(i)}
          >
            {hot === i ? (
              <Tip at={i / 23}>
                {name} · {p2(new Date(hoursFrom + i * HOUR_MS).getHours())}:00 · {v === null ? "no data" : `${Math.round(v * 100)}% of 5h`}
              </Tip>
            ) : null}
          </span>
        ))}
      </div>
    </div>
  );
}

const HEAT_SWATCHES = HEAT.map((className) => ({ className }));

function WhenYouWork({ weekHour }: { weekHour: number[][] }) {
  const [hot, setHot] = useState<[number, number] | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  const cell = width ? fitCell(width, 24, true) : PX.m;
  const flat = weekHour.flat();
  const level = levels(flat);
  const total = sum(flat);
  const byDay = WEEK_ROWS.map((r) => ({ ...r, n: sum(weekHour[r.day] ?? []) }));
  const byHour = HOURS.map((h) => sum(weekHour.map((row) => row[h] ?? 0)));
  const busyDay = byDay.reduce((a, b) => (b.n > a.n ? b : a));
  const busyHour = byHour.indexOf(maxOf(byHour));
  const summary = total
    ? `Sessions started by weekday and hour over the last 90 days: ${total} in total, most on ${busyDay.label}, busiest hour ${p2(busyHour)}:00.`
    : "No sessions started in the last 90 days.";

  return (
    <section className="glass min-w-0 p-4 sm:p-5" aria-label="When you work">
      <CardHead title="When you work" chip={<PixelLegend swatches={HEAT_SWATCHES} />} />
      <div className="pix-fit flex flex-col gap-5 pt-6 md:flex-row md:items-start md:justify-between md:gap-8" style={cellVars(cell)}>
        <div ref={ref} className="min-w-0 max-[348px]:overflow-x-auto md:flex-1">
          <div
            role="img"
            aria-label={summary}
            className="grid gap-(--gap)"
            style={{ gridTemplateColumns: `${GUTTER} repeat(24, var(--cell))`, gridTemplateRows: "repeat(7, var(--cell)) 16px", justifyContent: "start" }}
            onPointerLeave={(e) => e.pointerType === "mouse" && setHot(null)}
          >
            {WEEK_ROWS.flatMap((r, ri) => [
              <span key={r.label} aria-hidden className={`flex h-(--cell) items-center justify-end pr-(--gap) ${axis} leading-none`}>
                {r.label}
              </span>,
              ...HOURS.map((h) => {
                const n = weekHour[r.day]?.[h] ?? 0;
                const on = hot?.[0] === ri && hot[1] === h;
                return (
                  <span
                    key={`${r.label}-${h}`}
                    aria-hidden
                    className={`pix-cell relative ${HEAT[level(n)]} ${on ? "outline outline-1 outline-fg" : ""}`}
                    onPointerEnter={(e) => e.pointerType === "mouse" && setHot([ri, h])}
                    onClick={() => setHot([ri, h])}
                  >
                    {on ? (
                      <Tip at={h / 23}>
                        <b className="font-medium">{plural(n, "session")}</b> · {r.label} {p2(h)}:00
                      </Tip>
                    ) : null}
                  </span>
                );
              }),
            ])}
            <span aria-hidden />
            {HOURS.map((h) => (
              <span key={h} aria-hidden className={`relative h-4 ${axis}`}>
                {h % 6 === 0 ? <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{p2(h)}</span> : null}
              </span>
            ))}
          </div>
        </div>
        {total ? <Stats items={[{ k: "Last 90 days", v: plural(total, "session") }, { k: "Busiest day", v: busyDay.label }, { k: "Busiest hour", v: `${p2(busyHour)}:00` }]} /> : null}
      </div>
    </section>
  );
}

function toWeeks(days: Activity["days"]): Day[][] {
  const level = levels(days.map((d) => d.count));
  const weeks: Day[][] = [];
  for (const d of days) {
    if (parseDay(d.date).getDay() === 0 || weeks.length === 0) weeks.push([]);
    weeks[weeks.length - 1]?.push({ date: d.date, count: d.count, color: "", level: level(d.count) });
  }
  return weeks;
}

function YearCard({ days }: { days: Activity["days"] }) {
  const total = sum(days.map((d) => d.count));
  return (
    <section className="glass min-w-0 p-4 sm:p-5" aria-label="Sessions this year">
      <CardHead title="Sessions this year" chip={<span className="t-meta">{plural(total, "session")}</span>} />
      <Heatmap weeks={toWeeks(days)} unit="session" fit />
    </section>
  );
}

export function ActivityBand() {
  const { data: a, error } = usePolled(api.activity);
  if (!a) return error ? <Unavailable error={error} /> : null;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SessionChart days={a.days} />
      <WhenYouWork weekHour={a.weekHour} />
      <YearCard days={a.days} />
    </div>
  );
}
