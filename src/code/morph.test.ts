import { expect, test } from "bun:test";
import { matchTokens, pieces } from "./morph";

const words = (s: string) => s.split(" ");

test("pieces: words, punctuation runs and whitespace runs rebuild the text", () => {
  expect(pieces("const a = foo(1, 2);")).toEqual(["const", " ", "a", " ", "=", " ", "foo", "(", "1", ",", " ", "2", ");"]);
  expect(pieces("  x->y")).toEqual(["  ", "x", "->", "y"]);
  expect(pieces("")).toEqual([]);
  for (const s of ["a  b\t(c)", "héllo wörld", "{}"]) expect(pieces(s).join("")).toBe(s);
});

test("matchTokens: identical streams map to themselves", () => {
  expect([...matchTokens(words("a b c"), words("a b c"))!]).toEqual([0, 1, 2]);
});

test("matchTokens: insertions and deletions keep the order-preserving common tokens", () => {
  expect([...matchTokens(words("a b c d"), words("a x c d y"))!]).toEqual([0, -1, 2, 3, -1]);
  expect([...matchTokens(words("a b c"), words("c"))!]).toEqual([2]);
  expect([...matchTokens(words("a b c"), words("x y"))!]).toEqual([-1, -1]);
  expect([...matchTokens([], words("x y"))!]).toEqual([-1, -1]);
  expect([...matchTokens(words("x y"), [])!]).toEqual([]);
});

test("matchTokens: a moved token is matched once, in order", () => {
  const m = matchTokens(words("a b c d e"), words("a c d e b"))!;
  expect([...m]).toEqual([0, 2, 3, 4, -1]);
});

test("matchTokens: repeated tokens pair up left to right", () => {
  expect([...matchTokens(words("a a b a"), words("a b a a"))!].filter(i => i >= 0).length).toBe(3);
});

test("matchTokens: the pairing is a valid increasing common subsequence on random streams", () => {
  let seed = 11;
  const rand = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let t = 0; t < 200; t++) {
    const a = Array.from({ length: rand(30) }, () => String(rand(5)));
    const b = Array.from({ length: rand(30) }, () => String(rand(5)));
    const m = matchTokens(a, b)!;
    let prev = -1;
    m.forEach((i, j) => {
      if (i < 0) return;
      expect(i).toBeGreaterThan(prev);
      expect(a[i]).toBe(b[j]!);
      prev = i;
    });
  }
});

test("matchTokens: gives up (null) when the diff table would be too large", () => {
  const a = Array.from({ length: 3000 }, (_, i) => `a${i}`);
  const b = Array.from({ length: 3000 }, (_, i) => `b${i}`);
  expect(matchTokens(a, b)).toBeNull();
  const edited = a.slice();
  edited[1500] = "x";
  expect(matchTokens(a, edited)).not.toBeNull(); // a small edit is trimmed to a tiny middle
});
