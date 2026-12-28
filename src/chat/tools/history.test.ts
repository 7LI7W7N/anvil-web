import { describe, expect, test } from "bun:test";
import type { Msg, ToolResultMsg } from "../model";
import { buildHistory, pathKey } from "./history";
import { locateEdit, rangesToFocus } from "./locate";

const call = (id: string, name: string, args: Record<string, unknown>) => ({ type: "toolCall" as const, id, name, arguments: args });
const asst = (...content: ReturnType<typeof call>[]): Msg => ({ role: "assistant", content });
const result = (id: string, name: string, details: unknown, isError = false): ToolResultMsg => ({ role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: "ok" }], isError, details });

describe("pathKey", () => {
  test("unifies slashes and Windows case", () => {
    expect(pathKey("D:\\Work\\App\\src\\a.tsx")).toBe(pathKey("d:/work/app/src/a.tsx"));
    expect(pathKey("./src//a.ts")).toBe("src/a.ts");
  });
  test("keeps case on POSIX paths and strips the session folder", () => {
    expect(pathKey("/Home/Me/Src/A.ts")).toBe("/Home/Me/Src/A.ts");
    expect(pathKey("/home/me/src/a.ts", "/home/me")).toBe("src/a.ts");
    expect(pathKey("D:\\Work\\x\\src\\a.ts", "d:/work/x")).toBe(pathKey("src/a.ts", "d:/work/x"));
  });
});

describe("buildHistory", () => {
  const diff = (path: string) => ({ diff: " 1|a\n-2|b\n+2|c", path, op: "update" });
  test("groups edits and writes of one file, in call order", () => {
    const msgs: Msg[] = [
      asst(call("1", "write", { path: "D:/Work/x/a.ts", content: "a\nb" })),
      asst(call("2", "edit", { input: "[D:/Work/x/a.ts#1]" }), call("3", "edit", { path: "b.ts" })),
      asst(call("4", "edit", { input: "[x]" })),
    ];
    const results = new Map<string, ToolResultMsg>([
      ["2", result("2", "edit", diff("D:\\Work\\x\\A.ts"))],
      ["3", result("3", "edit", diff("b.ts"))],
      ["4", result("4", "edit", diff("D:\\Work\\x\\a.ts"))],
    ]);
    const h = buildHistory(msgs, results);
    expect(h.byCall.get("1")?.map(c => c.callId)).toEqual(["1", "2", "4"]);
    expect(h.byCall.get("4")).toBe(h.byCall.get("1"));
    expect(h.byCall.has("3")).toBe(false);
    expect(h.byCall.get("2")?.[1]?.title).toBe("update +1 −1");
    expect(h.version).toBe(3);
  });
  test("ignores non-file writes and single changes", () => {
    const h = buildHistory([asst(call("1", "write", { path: "agent://X", content: "hi" }), call("2", "write", { path: "agent://X", content: "ho" }))], new Map());
    expect(h.byCall.size).toBe(0);
  });
});

describe("locateEdit", () => {
  const rows = [
    { kind: "ctx", n: 1, text: "one" },
    { kind: "del", n: 2, text: "two" },
    { kind: "add", n: 2, text: "TWO" },
    { kind: "add", n: 3, text: "TWO-B" },
    { kind: "ctx", n: 3, text: "three" },
  ] as const;
  test("finds the added lines", () => {
    expect(locateEdit("zero\none\nTWO\nTWO-B\nthree\nfour", rows)).toEqual([{ start: 3, end: 4 }]);
    expect(rangesToFocus([{ start: 3, end: 4 }, { start: 9, end: 9 }])).toBe("3-4, 9");
  });
  test("finds the added lines when the context changed", () => {
    expect(locateEdit("1\nTWO\nTWO-B\nsomething else", rows)).toEqual([{ start: 2, end: 3 }]);
  });
  test("says the file changed when the new text is gone", () => {
    expect(locateEdit("one\ntwo\nthree", rows)).toBeUndefined();
  });
  test("a pure deletion focuses the lines that now meet", () => {
    const del = [{ kind: "ctx", text: "a" }, { kind: "del", text: "b" }, { kind: "ctx", text: "c" }] as const;
    expect(locateEdit("x\na\nc\ny", del)).toEqual([{ start: 2, end: 3 }]);
  });
  test("tolerates CRLF files", () => {
    expect(locateEdit("one\r\nTWO\r\nTWO-B\r\nthree\r\n", rows)).toEqual([{ start: 2, end: 3 }]);
  });
});
