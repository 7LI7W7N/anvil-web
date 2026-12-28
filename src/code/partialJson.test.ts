import { describe, expect, test } from "bun:test";
import { partialField, partialFields, partialReader } from "./partialJson";

const write = { path: "src/a.ts", content: 'import x from "y";\nconst a = "é\\n";\n\tend 😀 \u2028 / done' };
const edit = { path: "b.ts", oldText: "a\\b", newText: "line1\r\nline2", all: true, count: 3, ratio: -1.5e2 };
const bash = { command: "echo \"hi\"\nls -la | grep 'x'", timeout: 30, background: false };

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

describe("partialFields", () => {
  test("complete flat JSON equals JSON.parse", () => {
    for (const o of [write, edit, bash, {}, { a: "" }, { a: null }]) {
      const expected = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
      expect(partialFields(JSON.stringify(o))).toEqual(expected);
      expect(partialFields(JSON.stringify(o, null, 2))).toEqual(expected);
    }
  });

  test("every prefix yields monotonic growing prefixes of final strings", () => {
    for (const o of [write, edit, bash]) {
      const text = JSON.stringify(o);
      const prev: Record<string, string> = {};
      for (let i = 0; i <= text.length; i++) {
        const f = partialFields(text.slice(0, i));
        for (const [k, v] of Object.entries(f)) {
          const final = (o as Record<string, unknown>)[k];
          if (typeof v === "string") {
            expect(typeof final).toBe("string");
            expect((final as string).startsWith(v)).toBe(true);
            expect(v.startsWith(prev[k] ?? "")).toBe(true);
            prev[k] = v;
          } else expect(v as unknown).toBe(final);
          if (typeof v === "string") expect(v).not.toMatch(/[\ud800-\udbff]$/);
        }
      }
    }
  });

  test("escape cut mid-sequence is dropped", () => {
    expect(partialField('{"a":"x\\', "a")).toBe("x");
    expect(partialField('{"a":"x\\u00', "a")).toBe("x");
    expect(partialField('{"a":"x\\u0041', "a")).toBe("xA");
    expect(partialField('{"a":"x\\n', "a")).toBe("x\n");
    expect(partialField('{"a":"\\ud83d', "a")).toBe("");
    expect(partialField('{"a":"\\ud83d\\ude00', "a")).toBe("😀");
  });

  test("all escapes decode", () => {
    expect(partialField('{"a":"\\n\\t\\"\\\\\\/\\b\\f\\r\\u00e9"}', "a")).toBe('\n\t"\\/\b\f\r\u00e9');
  });

  test("nested values are skipped without breaking later keys", () => {
    const j = '{"a":{"x":"}]\\"","y":[1,{"z":"}"}]},"b":[1,2],"c":"ok","d":2}';
    expect(partialFields(j)).toEqual({ c: "ok", d: 2 });
    expect(partialFields('{"a":{"x":1')).toEqual({});
  });

  test("whitespace, BOM, garbage", () => {
    expect(partialFields('\uFEFF  {\n "a" : "x" ,\t"b" :\n 1 }')).toEqual({ a: "x", b: 1 });
    expect(partialFields("")).toEqual({});
    expect(partialFields("nope")).toEqual({});
    expect(partialFields('{"a"')).toEqual({});
    expect(partialFields('{"a":tr')).toEqual({});
    expect(partialFields('{"a":12')).toEqual({});
  });

  test("partialField returns strings only", () => {
    expect(partialField('{"a":1,"b":"x', "a")).toBeUndefined();
    expect(partialField('{"a":1,"b":"x', "b")).toBe("x");
    expect(partialField("{}", "z")).toBeUndefined();
  });
});

describe("partialReader", () => {
  test("random chunkings equal one-shot at every step", () => {
    const rand = rng(42);
    for (const o of [write, edit, bash]) {
      const text = JSON.stringify(o);
      for (let round = 0; round < 30; round++) {
        const r = partialReader();
        let pos = 0;
        while (pos < text.length) {
          const len = 1 + Math.floor(rand() * 7);
          const got = r.push(text.slice(pos, pos + len));
          pos += len;
          expect(got).toEqual(partialFields(text.slice(0, pos)));
        }
      }
    }
  });

  test("1 MB content via reader is fast", () => {
    const content = "const x = 1; // \\ \"q\"\n".repeat(45000);
    const text = JSON.stringify({ path: "big.ts", content });
    expect(text.length).toBeGreaterThan(1_000_000);
    const r = partialReader();
    const t0 = performance.now();
    let last: Record<string, unknown> = {};
    for (let i = 0; i < text.length; i += 256) last = r.push(text.slice(i, i + 256));
    const ms = performance.now() - t0;
    console.log(`1MB reader: ${ms.toFixed(1)} ms`);
    expect(last.content).toBe(content);
    expect(ms).toBeLessThan(150);
  });
});
