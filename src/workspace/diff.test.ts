import { expect, test } from "bun:test";
import { diffDetails, toDiff } from "./diff";

// Trimmed from real ~/.omp/agent/sessions tool results.
const numbered = ' 4|def needs_restock(item, threshold=5):\n 5|    """doc"""\n-6|    return item["s"x"] <= threshold\n+6|    return item["qty"] <= threshold\n 7|6.*\n+8|\n+9|def total_value(items):\n\n 20|tail';

test("edit: numbered details.diff, blank line = gap", () => {
  const [f] = toDiff("edit", { input: "[inventory.py#EC00]\nPUT 6:\n+x" }, { details: { diff: numbered, path: "C:\\p\\inventory.py", op: "update", oldText: "big" } }) ?? [];
  expect(f?.path).toBe("C:\\p\\inventory.py");
  expect([f?.added, f?.removed]).toEqual([3, 1]);
  expect(f?.rows[2]).toEqual({ kind: "del", n: 6, text: '    return item["s"x"] <= threshold' });
  expect(f?.rows.some((r) => r.kind === "gap")).toBe(true);
});

test("edit: @@ hunk headers become gaps; leading @@ dropped", () => {
  const [f] = toDiff("edit", {}, { details: { diff: "@@ -3,2 +3,2 @@\n 3|a\n-4|b\n+4|c\n@@ -9,1 +9,1 @@\n 9|z", path: "x.py" } }) ?? [];
  expect(f?.rows.map((r) => r.kind)).toEqual(["ctx", "del", "add", "gap", "ctx"]);
});

test("edit: perFileResults gives one entry per file", () => {
  const d = { diff: "joined", perFileResults: [{ path: "a.md", diff: "-1|x\n+1|y", op: "update" }, { path: "b.md", diff: "+1|new", op: "create" }] };
  expect(toDiff("edit", {}, { details: diffDetails(d) })?.map((f) => f.path)).toEqual(["a.md", "b.md"]);
});

test("edit: rename-only keeps a header with no rows", () => {
  const [f] = toDiff("edit", {}, { details: { diff: "", move: "C:\\t\\signals.py", path: "C:\\t\\signals.py" } }) ?? [];
  expect([f?.move, f?.rows.length]).toEqual(["C:\\t\\signals.py", 0]);
});

test("edit: old_string/new_string args work before details arrive; errors yield nothing", () => {
  const args = { path: "calc.py", old_string: "a\nb\nc", new_string: "a\nB\nc" };
  expect(toDiff("edit", args)?.[0]?.rows).toEqual([{ kind: "del", text: "b" }, { kind: "add", text: "B" }]);
  expect(toDiff("edit", args, { isError: true })).toBeUndefined();
});

test("edit: apply_patch style input", () => {
  const input = "*** Begin Patch\n*** Update File: inventory.py\n@@\n-old\n+new\n ctx\n*** End Patch";
  const [f] = toDiff("edit", { input }) ?? [];
  expect([f?.path, f?.added, f?.removed]).toEqual(["inventory.py", 1, 1]);
});

test("write: content shown as added lines; non-file targets ignored", () => {
  const [f] = toDiff("write", { path: "calc.py", content: "print(1)\nprint(2)\n" }, { details: { resolvedPath: "C:\\x\\calc.py" } }) ?? [];
  expect([f?.added, f?.rows[1]]).toEqual([2, { kind: "add", n: 2, text: "print(2)" }]);
  expect(toDiff("write", { path: "proc://svc/kill", content: "" })).toBeUndefined();
});

test("ast_edit: -N:/+N: lines under a [path#tag] header", () => {
  const text = "[src/a.ts#1A2B]\n-12:const a = 1;\n+12:let a = 1;\n\n[src/b.ts#3C4D]\n-3:x\n+3:y";
  expect(toDiff("ast_edit", {}, { text })?.map((f) => [f.path, f.added, f.removed])).toEqual([["src/a.ts", 1, 1], ["src/b.ts", 1, 1]]);
});

test("other tools and diff-less edits yield undefined", () => {
  expect(toDiff("bash", { command: "ls" })).toBeUndefined();
  expect(toDiff("edit", { input: "[a#1111]\nPUT 1:\n+x" }, { details: {} })).toBeUndefined();
});
