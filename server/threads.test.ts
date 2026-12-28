import { expect, test } from "bun:test";
import { threads } from "./threads";

const dir = "C:\\Users\\me\\.omp\\agent\\sessions\\-tmp\\";
const file = (ts: string, id: string) => `${dir}${ts}_${id}.jsonl`;
const s = (id: string, created: number, active: number, parent?: string) => ({ id, path: file(`t${created}`, id), created, active, ...(parent ? { parent } : {}) });

test("id-style edge (lease move) joins parent and child", () => {
  const t = threads([s("a", 1, 10), s("b", 2, 20, "a")]);
  expect(t.get("a")).toEqual({ threadId: "a", tip: false, versions: ["b", "a"] });
  expect(t.get("b")).toEqual({ threadId: "a", tip: true, versions: ["b", "a"] });
});

test("path-style edge (edit/fork) resolves case- and slash-insensitively", () => {
  const a = s("a", 1, 10);
  const t = threads([a, s("b", 2, 20, a.path.toUpperCase().replace(/\\/g, "/"))]);
  expect(t.get("b")?.threadId).toBe("a");
  expect(t.get("a")?.tip).toBe(false);
});

test("a deleted parent is bridged by links; without them the family splits", () => {
  const gone = "ghost-id";
  const a = s("a", 1, 10);
  const c = s("c", 3, 30, file("t2", gone)); // path-style parent whose file is gone
  expect(threads([a, c]).get("c")?.threadId).toBe("c");
  const t = threads([a, c], { [gone]: "a" });
  expect(t.get("c")).toEqual({ threadId: "a", tip: true, versions: ["c", "a"] });
  // id-style dangling parent bridges the same way
  expect(threads([a, s("d", 4, 40, gone)], { [gone]: "a" }).get("d")?.threadId).toBe("a");
});

test("tip is the newest conversation activity, not mtime; ties go to the newest created", () => {
  const t = threads([s("a", 1, 50), s("b", 2, 20, "a"), s("c", 3, 50, "a")]);
  expect(t.get("a")?.versions).toEqual(["c", "a", "b"]);
  expect(t.get("c")?.tip).toBe(true);
  expect(t.get("a")?.threadId).toBe("a");
});

test("a parent cycle terminates", () => {
  const t = threads([s("a", 1, 10, "b"), s("b", 2, 20, "a")], { a: "a", x: "y", y: "x" });
  expect(t.get("a")?.versions).toEqual(["b", "a"]);
});

test("lone sessions are their own thread", () => {
  const t = threads([s("a", 1, 10), s("b", 2, 20)]);
  expect(t.get("a")).toEqual({ threadId: "a", tip: true, versions: ["a"] });
  expect(t.get("b")).toEqual({ threadId: "b", tip: true, versions: ["b"] });
});
