import { expect, test } from "bun:test";
import { actionLabel, nextToggle, reduce, splitPrompt, type SessionState } from "./live";
import type { RpcFrame } from "./protocol";

const blank: SessionState = { hydrated: false, messages: [], streaming: null, tools: {}, isStreaming: false, dialogs: [], notices: [], todoPhases: [], levels: [], commands: [], queue: { steering: [], followUp: [], liveSteered: 0 }, compacting: false, subagents: {}, btw: [], btwUnread: 0, bash: null, seq: 0 };
const run = (frames: RpcFrame[]): SessionState => frames.reduce<SessionState>((s, f) => reduce(s, f, 1000), blank);
const upd = (assistantMessageEvent: Record<string, unknown>) => ({ type: "message_update", messageId: "m", message: { role: "assistant" }, assistantMessageEvent });

test("delta stream builds blocks, message_end replaces them and keeps thinking duration", () => {
  const mid = run([{ type: "message_start", messageId: "m", message: { role: "assistant" } }, upd({ type: "thinking_start", contentIndex: 0 }), upd({ type: "thinking_delta", contentIndex: 0, delta: "hm" }), upd({ type: "thinking_end", contentIndex: 0, content: "hmm" }), upd({ type: "text_delta", contentIndex: 1, delta: "hi" })]);
  expect(mid.streaming?.content).toEqual([{ type: "thinking", thinking: "hmm", startedAt: 1000, live: false, ms: 0 }, { type: "text", text: "hi" }]);
  const end = reduce(mid, { type: "message_end", messageId: "m", message: { role: "assistant", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "hi!" }] } });
  expect(end.streaming).toBeNull();
  expect(end.messages).toHaveLength(1);
  expect(JSON.stringify(end.messages[0])).toContain('"ms":0');
});

test("tool run lifecycle and ask dialog cancel", () => {
  const s = run([{ type: "tool_execution_start", toolCallId: "c", toolName: "bash", args: { command: "ls" } }, { type: "tool_execution_end", toolCallId: "c", toolName: "bash", result: { content: [{ type: "text", text: "ok" }] }, isError: true }, { type: "extension_ui_request", id: "d", method: "confirm", title: "t", message: "m" }]);
  expect(s.tools.c?.status).toBe("error");
  expect(s.dialogs).toHaveLength(1);
  expect(reduce(s, { type: "extension_ui_request", id: "x", method: "cancel", targetId: "d" }).dialogs).toHaveLength(0);
});

test("subagent frames merge into one row; terminal lifecycle sets endedAt", () => {
  const s = run([
    { type: "subagent_lifecycle", payload: { id: "a1", agent: "task", description: "ping", status: "started", index: 0 } },
    { type: "subagent_progress", payload: { progress: { id: "a1", index: 0, agent: "task", status: "running", task: "t", currentTool: "read", toolCount: 2, tokens: 50, cost: 0.01, durationMs: 400, recentOutput: ["", "hi"] } } },
    { type: "subagent_lifecycle", payload: { id: "a1", agent: "task", status: "completed", index: 0 } },
  ]);
  expect(Object.keys(s.subagents)).toEqual(["a1"]);
  expect(s.subagents.a1).toMatchObject({ status: "completed", description: "ping", toolCount: 2, tokens: 50, lastOutput: "hi", endedAt: 1000, activity: undefined });
});

test("goal_updated and btw stream", () => {
  let s = run([{ type: "goal_updated", goal: { id: "g", objective: "ship", status: "paused", tokensUsed: 5, timeUsedSeconds: 1, tokenBudget: 100 } }]);
  expect(s.goal).toMatchObject({ objective: "ship", status: "paused", tokenBudget: 100 });
  expect(reduce(s, { type: "goal_updated", goal: null }).goal).toBeNull();
  s = run([
    { type: "btw_record", record: { id: "b", question: "q?", answer: "", status: "running", leafId: null, createdAt: 1, updatedAt: 1 } },
    { type: "btw_delta", recordId: "b", delta: "He" },
    { type: "btw_delta", recordId: "b", delta: "llo" },
  ]);
  expect(s.btw[0]?.answer).toBe("Hello");
  s = reduce(s, { type: "btw_record", record: { id: "b", question: "q?", answer: "Hello", status: "complete", leafId: null, createdAt: 1, updatedAt: 2 } });
  expect(s.btw[0]?.status).toBe("complete");
  expect(s.btwUnread).toBe(1);
});

test("ask-tool fallback frames parse marker, checked state and prompt style", () => {
  const ui = (f: Record<string, unknown>) => ({ type: "extension_ui_request", ...f });
  const s = run([
    ui({ id: "a", method: "select", title: "Context paragraph one.\n\n- Point A\n- Point B\n\nDatabase", options: ["Postgres: managed", "SQLite: one file", "Other (type your own)"], initialIndex: 0, selectionMarker: "radio" }),
    ui({ id: "b", method: "select", title: "(1 selected) Features", options: ["Auth", "Billing", "Other (type your own)", "\uf00c Done selecting"], initialIndex: 0, selectionMarker: "checkbox", checkedIndices: [0], markableCount: 3 }),
    ui({ id: "c", method: "editor", title: "Notes", prefill: "draft", promptStyle: true }),
    ui({ id: "d", method: "input", title: "Name", placeholder: "your name" }),
    ui({ id: "e", method: "select", title: "plain", options: ["x"], selectionMarker: "bogus", checkedIndices: "nope", markableCount: "3" }),
  ]);
  expect(s.dialogs[0]).toMatchObject({ method: "select", marker: "radio", initialIndex: 0, checked: undefined, markable: undefined });
  expect(s.dialogs[1]).toMatchObject({ method: "select", marker: "checkbox", initialIndex: 0, checked: [0], markable: 3 });
  expect(s.dialogs[2]).toMatchObject({ method: "editor", prefill: "draft", promptStyle: true });
  expect(s.dialogs[3]).toMatchObject({ method: "input", placeholder: "your name" });
  expect(s.dialogs[4]).toMatchObject({ marker: undefined, checked: undefined, markable: undefined });
});

test("splitPrompt separates context blocks from the question", () => {
  expect(splitPrompt("Context paragraph one.\n\n- Point A\n- Point B\n\nDatabase")).toEqual({ context: ["Context paragraph one.", "- Point A\n- Point B"], question: "Database" });
  expect(splitPrompt("(1 selected) Features")).toEqual({ context: [], question: "Features", selected: 1 });
  expect(splitPrompt("line one\nQuestion?")).toEqual({ context: ["line one"], question: "Question?" });
});

test("actionLabel strips the private-use glyph", () => {
  expect(actionLabel("\uf00c Done selecting")).toBe("Done selecting");
});

test("nextToggle walks toward the target one label at a time, then Done", () => {
  const options = ["Auth", "Billing", "Other (type your own)", "\uf00c Done selecting"];
  expect(nextToggle(options, [0], new Set(["Auth", "Billing"]), 3)).toBe("Billing");
  expect(nextToggle(options, [0, 1], new Set(["Auth", "Billing"]), 3)).toBe("\uf00c Done selecting");
  expect(nextToggle(options, [0], new Set(), 3)).toBe("Auth");
  expect(nextToggle(options, [], new Set(["Other (type your own)"]), 3, "Other (type your own)")).toBe("\uf00c Done selecting");
});
