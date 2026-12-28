import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

/**
 * Pixel grid: every square the UI draws (chart cells, legend swatches, status squares, markers) is one of two cell
 * sizes on a 4 px base unit, with gap = cell / 4, so cell : gap is always 4 : 1 and the pitch (cell + gap) is 10 / 15.
 * S (8) is for legends, status squares, markers and cramped charts (KPI sparkbars, phones); M (12) is the chart cell.
 * The numbers mirror --pix-s / --pix-m in styles.css; DESIGN.md "Pixel grid" is the rule set.
 */
export const PX = { s: 8, m: 12 } as const;
const LADDER = [PX.m, PX.s];

export const gapOf = (cell: number) => cell / 4;
export const pitchOf = (cell: number) => cell + cell / 4;
/** Size of `n` cells and the gaps between them (no trailing gap). */
export const spanOf = (n: number, cell: number) => n * pitchOf(cell) - gapOf(cell);
/** Columns of `cell` that fit `avail` px. */
export const colsIn = (avail: number, cell: number) => Math.max(0, Math.floor((avail + gapOf(cell)) / pitchOf(cell)));
/** Label gutter in front of every chart: 3 M pitches (45 px) whatever the cell size, so the first cell column of each
 *  chart card starts at the same x and the axis labels right-align on one edge. */
export const LEAD = 3 * pitchOf(PX.m);

/** Largest chart cell (M, else S) whose `cols` columns, after the LEAD gutter when `lead` is set, fit `avail`; S when none does. */
export function fitCell(avail: number, cols: number, lead = false): number {
  for (const c of LADDER) if ((lead ? LEAD : 0) + spanOf(cols, c) <= avail) return c;
  return PX.s;
}

/** Sets --cell on a chart root that also carries `pix-fit` (which derives --gap and --pitch). */
export const cellVars = (cell: number) => ({ "--cell": `${cell}px` }) as CSSProperties;

/** Content width of the element behind the returned ref, kept current; 0 until measured. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export type Swatch = { className?: string; style?: CSSProperties };

/** Legend swatches: 8 px cells, 2 px apart. */
export const Swatches = ({ swatches }: { swatches: Swatch[] }) => (
  <span aria-hidden className="pix-s flex items-center gap-(--gap)">
    {swatches.map((s, i) => (
      <span key={i} className={`pix-cell ${s.className ?? ""}`} style={s.style} />
    ))}
  </span>
);

/** "Less ▪▪▪▪▪ More": one 16 px line, text and swatches centred on it. */
export const PixelLegend = ({ swatches, low = "Less", high = "More" }: { swatches: Swatch[]; low?: string; high?: string }) => (
  <div aria-hidden className="flex h-4 items-center gap-2 text-[11px] leading-4 text-faint">
    {low}
    <Swatches swatches={swatches} />
    {high}
  </div>
);
