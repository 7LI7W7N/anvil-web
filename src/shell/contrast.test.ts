import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Reads the real tokens: the purple set is the @theme block, mono overrides it in :root[data-theme="mono"].
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const block = (opener: string) => css.slice(css.indexOf(opener)).split("}")[0] ?? "";
const read = (b: string) => Object.fromEntries([...b.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6})/g)].map(m => [m[1], m[2]]));
const purple = read(block("@theme {"));
const THEMES: Record<string, Record<string, string>> = { purple, mono: { ...purple, ...read(block(':root[data-theme="mono"]')) } };

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const lum = (c: number[]) => {
  const [r, g, b] = c.map(v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const over = (top: number[], alpha: number, under: number[]) => top.map((v, i) => v * alpha + under[i]! * (1 - alpha));

const SYNTAX = ["kw", "fn", "type", "str", "num", "com", "var", "prop", "tag", "attr", "punct", "meta", "add", "del"];

for (const [name, t] of Object.entries(THEMES)) {
  const c = (k: string) => {
    const hex = t[k];
    if (!hex) throw new Error(`no --color-${k} in ${name}`);
    return channels(hex);
  };
  test(`${name}: text tokens reach 4.5:1 on bg and surface`, () => {
    for (const k of ["heading", "fg", "muted", "faint", "accent-soft", "ok", "warn", "err"])
      for (const on of ["bg", "surface"]) expect(ratio(c(k), c(on)), `${k} on ${on}`).toBeGreaterThanOrEqual(4.5);
  });
  test(`${name}: primary button label reaches 4.5:1 on the accent fill`, () => expect(ratio(c("on-accent"), c("accent"))).toBeGreaterThanOrEqual(4.5));
  test(`${name}: body text reaches 4.5:1 on the user bubble (accent at 15% over bg)`, () => expect(ratio(c("fg"), over(c("accent"), 0.15, c("bg")))).toBeGreaterThanOrEqual(4.5));
  test(`${name}: focus ring reaches 3:1 on bg and surface`, () => {
    for (const on of ["bg", "surface"]) expect(ratio(c("accent-hover"), c(on)), `ring on ${on}`).toBeGreaterThanOrEqual(3);
  });
  test(`${name}: every syntax colour reaches 4.5:1 on bg, surface, the code panel and both diff row fills`, () => {
    for (const k of SYNTAX)
      for (const on of ["bg", "surface", "code-panel", "syn-add-bg", "syn-del-bg"]) expect(ratio(c(`syn-${k}`), c(on)), `syn-${k} on ${on}`).toBeGreaterThanOrEqual(4.5);
  });
  test(`${name}: code text and the title bar text reach 4.5:1 on the panel and the frame`, () => {
    for (const k of ["fg", "muted", "faint"])
      for (const on of ["code-panel", "code-frame"]) expect(ratio(c(k), c(on)), `${k} on ${on}`).toBeGreaterThanOrEqual(4.5);
  });
  // Line numbers are decorative (aria-hidden, the row text carries the meaning), so they are held to 2.5:1, not 4.5:1:
  // dim enough to sit behind the code, still readable when you look for a number. Hover and the caret row use muted.
  test(`${name}: the code gutter number reaches 2.5:1 on the panel and stays dimmer than faint`, () => {
    expect(ratio(c("code-gutter"), c("code-panel"))).toBeGreaterThanOrEqual(2.5);
    expect(ratio(c("code-gutter"), c("code-panel"))).toBeLessThan(ratio(c("faint"), c("code-panel")));
  });
}

// Mono has no hue: its own block must define every syntax colour (not inherit the purple one) and each must be a pure grey.
test("mono: syntax colours and diff fills are defined in the mono block and are pure greys", () => {
  const own = read(block(':root[data-theme="mono"]'));
  for (const k of [...SYNTAX, "add-bg", "del-bg"]) {
    const hex = own[`syn-${k}`];
    expect(hex, `--color-syn-${k} in mono`).toBeDefined();
    const [r, g, b] = channels(hex!);
    expect(r === g && g === b, `syn-${k} ${hex} is grey`).toBe(true);
  }
});

test("purple: syntax colours are distinct from each other where the kinds differ in hue", () => {
  const values = SYNTAX.map(k => purple[`syn-${k}`]);
  for (const v of values) expect(v).toBeDefined();
  expect(new Set(values).size).toBe(SYNTAX.length);
});
