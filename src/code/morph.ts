// Token morph between two versions of the same code window: tokens present in both slide to their new place, removed
// ones blur out where they were, new ones blur in. An order-preserving LCS on the token streams decides which is which;
// the motion is FLIP (measure old positions, render the new text, animate from old to new) on the Web Animations API.

export const MORPH_MAX_LINES = 300;
export const MORPH_MS = 400;
/** The LCS table is n x m cells of 16 bits; past this the edit is too large to morph and the swap is instant. */
const MAX_CELLS = 4_000_000;

const PIECE = /\s+|\w+|[^\w\s]+/g;
/** Splits token text into words, runs of punctuation and runs of whitespace, so a morph moves words rather than whole tokens. */
export const pieces = (v: string): string[] => v.match(PIECE) ?? [];

export function lineCount(s: string): number {
  let n = 1;
  for (let i = s.indexOf("\n"); i >= 0 && n <= MORPH_MAX_LINES; i = s.indexOf("\n", i + 1)) n++;
  return n;
}

export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A morph runs only for small code and never under reduced motion. */
export const morphOK = (before: string, after: string) => !prefersReducedMotion() && lineCount(before) <= MORPH_MAX_LINES && lineCount(after) <= MORPH_MAX_LINES;

/** For every index of `b`, the index of its partner in `a` (an order-preserving LCS), or -1 when it is new. Null when the edit is too large. */
export function matchTokens(a: readonly string[], b: readonly string[]): Int32Array | null {
  const out = new Int32Array(b.length).fill(-1);
  let lo = 0;
  for (const lim = Math.min(a.length, b.length); lo < lim && a[lo] === b[lo]; lo++) out[lo] = lo;
  let ea = a.length;
  let eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) out[--eb] = --ea;
  const n = ea - lo;
  const m = eb - lo;
  if (!n || !m) return out;
  if (n * m > MAX_CELLS) return null;
  // dp[i][j]: LCS length of a[lo+i..ea) and b[lo+j..eb), filled backwards so the walk below runs forwards.
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[lo + i] === b[lo + j] ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[lo + i] === b[lo + j]) out[lo + j++] = lo + i++;
    else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) i++;
    else j++;
  }
  return out;
}

/** One word on screen: its syntax kind, text, and top-left corner relative to the code content box. */
export type Snap = { k: string; v: string; x: number; y: number }[];

/** Rendered words carry `data-m="<kind>"`; ghosts and everything else do not. */
export function snapshot(content: HTMLElement): Snap {
  const o = content.getBoundingClientRect();
  return Array.from(content.querySelectorAll<HTMLElement>("[data-m]"), el => {
    const r = el.getBoundingClientRect();
    return { k: el.dataset.m!, v: el.textContent ?? "", x: r.left - o.left, y: r.top - o.top };
  });
}

/** Stops a running morph: running animations jump to their end state and the ghosts go. */
export function stopMorph(content: HTMLElement, layer: HTMLElement) {
  for (const a of content.getAnimations({ subtree: true })) a.cancel();
  layer.replaceChildren();
}

/** Animates the freshly rendered content from `before`. `layer` is an absolutely positioned child of `content` that holds the ghosts. */
export function playMorph(content: HTMLElement, layer: HTMLElement, before: Snap) {
  const els = Array.from(content.querySelectorAll<HTMLElement>("[data-m]"));
  const match = matchTokens(
    before.map(p => `${p.k} ${p.v}`),
    els.map(el => `${el.dataset.m} ${el.textContent}`),
  );
  if (!match) return;
  const o = content.getBoundingClientRect();
  const easing = getComputedStyle(document.documentElement).getPropertyValue("--ease-out").trim() || "ease-out";
  const opts: KeyframeAnimationOptions = { duration: MORPH_MS, easing };
  const kept = new Set<number>();
  els.forEach((el, j) => {
    const i = match[j]!;
    if (i < 0) {
      el.animate([{ opacity: 0, filter: "blur(4px)" }, { opacity: 1, filter: "blur(0px)" }], opts);
      return;
    }
    kept.add(i);
    const r = el.getBoundingClientRect();
    const dx = before[i]!.x - (r.left - o.left);
    const dy = before[i]!.y - (r.top - o.top);
    if (Math.abs(dx) + Math.abs(dy) > 0.5) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], opts);
  });
  before.forEach((p, i) => {
    if (kept.has(i)) return;
    const g = document.createElement("span");
    g.className = `syn-${p.k} absolute top-0 left-0 whitespace-pre`;
    g.textContent = p.v;
    g.style.transform = `translate(${p.x}px, ${p.y}px)`;
    layer.append(g);
    g.animate([{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(4px)" }], { ...opts, fill: "forwards" }).onfinish = () => g.remove();
  });
}
