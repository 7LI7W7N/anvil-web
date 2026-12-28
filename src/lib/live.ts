// Single WebSocket to /ws + external store of live omp sessions. Frames are reduced per session key.
import { useSyncExternalStore } from "react";
import { blocks, normalize, resultParts, type AssistantMsg, type Block, type Msg, type Part, type ThinkingBlock } from "../chat/model";
import { haptic } from "./haptics";
import { branchUsers, findUser } from "./entries";
import { go, type View } from "./nav";
import type { ApprovalMode, ClientMsg, LiveInfo, RpcFrame, ServerMsg, TerminalSession } from "./protocol";
import { toast } from "./toast";
import { errText, isRec, num, str } from "./util";

// ───────────────────────────── state types ─────────────────────────────

export type ToolRun = {
  id: string;
  name: string;
  args: unknown;
  intent?: string;
  status: "running" | "done" | "error";
  startedAt: number;
  endedAt?: number;
  result?: Part[];
};
export type Streaming = { messageId: string; content: Block[]; startedAt: number };
export type AskQuestion = {
  id: string;
  question: string;
  header?: string;
  options: { label: string; description?: string; preview?: string }[];
  multi?: boolean;
  recommended?: number;
};
export type Dialog =
  | { id: string; method: "select"; title: string; options: string[]; details: (string | undefined)[]; initialIndex?: number; marker?: "radio" | "checkbox"; checked?: number[]; markable?: number }
  | { id: string; method: "confirm"; title: string; message: string }
  | { id: string; method: "input"; title: string; placeholder?: string }
  | { id: string; method: "editor"; title: string; prefill?: string; promptStyle?: boolean }
  | { id: string; method: "ask"; questions: AskQuestion[] };
export type Notice = { id: number; level: "info" | "warning" | "error"; text: string };
export type TodoItem = { content: string; status: "pending" | "in_progress" | "completed" | "abandoned" | "blocked"; notes?: string };
export type TodoPhase = { name: string; tasks: TodoItem[] };
export type SlashCommand = { name: string; description?: string };
export type ModelRef = { provider: string; id: string; name: string; contextWindow?: number };
/** omp's displayable queue: `liveSteered` leading steering entries are already in the running response and cannot be removed. */
export type Queue = { steering: string[]; followUp: string[]; liveSteered: number };

export type SubagentStatus = "pending" | "running" | "completed" | "failed" | "aborted";
/** One omp subagent, merged from `get_subagents` and `subagent_lifecycle` / `subagent_progress` frames. */
export type Subagent = {
  id: string;
  index: number;
  agent: string;
  description?: string;
  task?: string;
  status: SubagentStatus;
  startedAt: number;
  endedAt?: number;
  /** Current tool intent or name while running. */
  activity?: string;
  lastOutput?: string;
  toolCount?: number;
  tokens?: number;
  cost?: number;
  durationMs?: number;
};
export type GoalStatus = "active" | "paused" | "budget-limited" | "complete" | "dropped";
export type Goal = { id: string; objective: string; status: GoalStatus; tokenBudget?: number; tokensUsed: number; timeUsedSeconds: number };
export type BtwStatus = "running" | "complete" | "cancelled" | "error" | "interrupted";
export type BtwTurn = { question: string; answer: string; status: BtwStatus; error?: string };
/** A side-question topic: first turn's fields plus follow-ups. The latest turn is the last follow-up, else the record itself. */
export type BtwRecord = BtwTurn & { id: string; followUps: BtwTurn[]; updatedAt: number };
export type CacheWarming = "off" | "streaming" | "idle";

export type SessionState = {
  hydrated: boolean;
  messages: Msg[];
  streaming: Streaming | null;
  tools: Record<string, ToolRun>;
  isStreaming: boolean;
  dialogs: Dialog[];
  notices: Notice[];
  todoPhases: TodoPhase[];
  model?: ModelRef;
  thinkingLevel?: string;
  levels: string[];
  commands: SlashCommand[];
  sessionName?: string;
  contextPercent?: number;
  contextTokens?: number;
  contextWindow?: number;
  cost?: number;
  queue: Queue;
  autoCompaction?: boolean;
  compacting: boolean;
  exit?: { code: number | null; stderr?: string };
  subagents: Record<string, Subagent>;
  /** `null` = no goal; `undefined` = not loaded yet. */
  goal?: Goal | null;
  btw: BtwRecord[];
  /** Chosen at open time (the server does not report it); absent = inherited from omp config. */
  approvalMode?: ApprovalMode;
  fastMode?: boolean;
  slowMode?: boolean;
  /** `slowModeSupported` from get_state; false = disabled with a reason. */
  slowSupported?: boolean;
  /** Not in get_state: starts as omp's default (`idle`) and follows what this UI sets. */
  cacheWarming?: CacheWarming;
  /** Side answers finished since the Side tab was last open. */
  btwUnread: number;
  /** A `!cmd` run in flight. */
  bash: { command: string } | null;
  /** Counts appended finished messages; hydrate uses it to detect events that raced the paging loop. */
  seq: number;
};

const EMPTY: SessionState = {
  hydrated: false,
  messages: [],
  streaming: null,
  tools: {},
  isStreaming: false,
  dialogs: [],
  notices: [],
  todoPhases: [],
  queue: { steering: [], followUp: [], liveSteered: 0 },
  compacting: false,
  levels: [],
  commands: [],
  subagents: {},
  btw: [],
  btwUnread: 0,
  bash: null,
  seq: 0,
};

// ───────────────────────────── store ─────────────────────────────

let liveList: LiveInfo[] = [];
let terminalSessions: TerminalSession[] = [];
/** Resolves once the server has sent the live list (a tab cold-opened from a notification must wait for it). */
const firstLive = Promise.withResolvers<void>();
let connected = false;
const sessions = new Map<string, SessionState>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (cb: () => void) => (listeners.add(cb), () => listeners.delete(cb));

/** Notices become toasts the moment they are reduced; `s.notices` stays empty in the store. */
function patch(key: string, fn: (s: SessionState) => SessionState) {
  let next = fn(sessions.get(key) ?? EMPTY);
  if (next.notices.length) {
    const title = liveList.find(l => l.key === key)?.title;
    for (const n of next.notices) toast({ title: n.text, description: title, tone: n.level === "error" ? "error" : "info", duration: n.level === "error" ? 0 : 5000 });
    next = { ...next, notices: [] };
  }
  sessions.set(key, next);
  emit();
}

export const useLiveSessions = (): LiveInfo[] => useSyncExternalStore(subscribe, () => liveList);
export const useTerminalSessions = (): TerminalSession[] => useSyncExternalStore(subscribe, () => terminalSessions);
export const useConnected = (): boolean => useSyncExternalStore(subscribe, () => connected);
export const useSession = (key: string): SessionState => useSyncExternalStore(subscribe, () => sessions.get(key) ?? EMPTY);

// ───────────────────────────── frame reducer ─────────────────────────────

let noticeId = 0;
function addNotice(s: SessionState, level: Notice["level"], text: string): SessionState {
  const n: Notice = { id: ++noticeId, level, text };
  return { ...s, notices: [...s.notices.slice(-3), n] };
}

function applyDelta(content: Block[], ev: Record<string, unknown>, now: number): Block[] {
  const type = str(ev.type) ?? "";
  const i = num(ev.contentIndex) ?? content.length - 1;
  if (i < 0) return content;
  const next = content.slice();
  while (next.length < i) next.push({ type: "text", text: "" });
  const cur = next[i];
  const delta = str(ev.delta) ?? "";
  switch (type) {
    case "text_start":
      next[i] = { type: "text", text: "" };
      break;
    case "text_delta":
      next[i] = { type: "text", text: (cur?.type === "text" ? cur.text : "") + delta };
      break;
    case "text_end":
      next[i] = { type: "text", text: str(ev.content) ?? (cur?.type === "text" ? cur.text : "") };
      break;
    case "thinking_start":
      next[i] = { type: "thinking", thinking: "", startedAt: now, live: true };
      break;
    case "thinking_delta": {
      const t: ThinkingBlock = cur?.type === "thinking" ? cur : { type: "thinking", thinking: "", startedAt: now, live: true };
      next[i] = { ...t, thinking: t.thinking + delta };
      break;
    }
    case "thinking_end": {
      const t: ThinkingBlock = cur?.type === "thinking" ? cur : { type: "thinking", thinking: "", startedAt: now };
      next[i] = { ...t, thinking: str(ev.content) ?? t.thinking, live: false, ms: t.startedAt ? now - t.startedAt : undefined };
      break;
    }
    case "toolcall_start":
      next[i] = { type: "toolCall", id: "", name: "", arguments: {}, json: "", live: true };
      break;
    case "toolcall_delta":
      if (cur?.type === "toolCall") next[i] = { ...cur, json: (cur.json ?? "") + delta };
      break;
    case "toolcall_end": {
      const call = blocks([ev.toolCall])[0];
      if (call) next[i] = call;
      break;
    }
    case "image_end": {
      const img = blocks([ev.content])[0];
      if (img) next[i] = img;
      break;
    }
  }
  return next;
}

function finishAssistant(msg: AssistantMsg, streaming: Streaming | null): AssistantMsg {
  if (!streaming) return msg;
  const content = msg.content.map((b, i) => {
    const live = streaming.content[i];
    return b.type === "thinking" && live?.type === "thinking" && live.ms != null ? { ...b, ms: live.ms } : b;
  });
  return { ...msg, content };
}

function applyState(s: SessionState, d: Record<string, unknown>): SessionState {
  const m = isRec(d.model) ? d.model : undefined;
  const model: ModelRef | undefined =
    m && str(m.id) && str(m.provider) ? { provider: str(m.provider) as string, id: str(m.id) as string, name: str(m.name) ?? (str(m.id) as string), contextWindow: num(m.contextWindow) } : s.model;
  const cu = isRec(d.contextUsage) ? d.contextUsage : undefined;
  return {
    ...s,
    model,
    thinkingLevel: str(d.thinkingLevel) ?? s.thinkingLevel,
    isStreaming: typeof d.isStreaming === "boolean" ? d.isStreaming : s.isStreaming,
    sessionName: str(d.sessionName) ?? s.sessionName,
    todoPhases: Array.isArray(d.todoPhases) ? parseTodos(d.todoPhases) : s.todoPhases,
    contextPercent: cu ? num(cu.percent) ?? s.contextPercent : s.contextPercent,
    contextTokens: cu ? num(cu.tokens) ?? s.contextTokens : s.contextTokens,
    autoCompaction: typeof d.autoCompactionEnabled === "boolean" ? d.autoCompactionEnabled : s.autoCompaction,
    compacting: typeof d.isCompacting === "boolean" ? d.isCompacting : s.compacting,
    queue: parseQueue(d.queuedMessages) ?? s.queue,
    contextWindow: cu ? num(cu.contextWindow) ?? s.contextWindow : s.contextWindow,
    goal: "goal" in d ? parseGoal(d.goal) : s.goal,
    fastMode: typeof d.fastModeEnabled === "boolean" ? d.fastModeEnabled : s.fastMode,
    slowMode: typeof d.slowModeEnabled === "boolean" ? d.slowModeEnabled : s.slowMode,
    slowSupported: typeof d.slowModeSupported === "boolean" ? d.slowModeSupported : s.slowSupported,
  };
}

function parseTodos(raw: unknown[]): TodoPhase[] {
  const phases: TodoPhase[] = [];
  for (const p of raw) {
    if (!isRec(p) || !Array.isArray(p.tasks)) continue;
    const tasks: TodoItem[] = [];
    for (const t of p.tasks) {
      if (!isRec(t) || typeof t.content !== "string") continue;
      const status = typeof t.status === "string" && ["pending", "in_progress", "completed", "abandoned", "blocked"].includes(t.status) ? (t.status as TodoItem["status"]) : "pending";
      tasks.push({ content: t.content, status, notes: str(t.notes) });
    }
    phases.push({ name: str(p.name) ?? "", tasks });
  }
  return phases;
}

function parseGoal(raw: unknown): Goal | null {
  const g = isRec(raw) && isRec(raw.goal) ? raw.goal : raw; // get_state wraps the goal in GoalModeState
  if (!isRec(g) || typeof g.objective !== "string") return null;
  return { id: str(g.id) ?? "", objective: g.objective, status: (str(g.status) ?? "active") as GoalStatus, tokenBudget: num(g.tokenBudget), tokensUsed: num(g.tokensUsed) ?? 0, timeUsedSeconds: num(g.timeUsedSeconds) ?? 0 };
}

const SUB_STATUS: Record<string, SubagentStatus> = { started: "running", pending: "pending", running: "running", completed: "completed", failed: "failed", aborted: "aborted" };
const subDone = (st: SubagentStatus) => st !== "running" && st !== "pending";

function upsertSub(s: SessionState, id: string, p: Partial<Subagent>, now: number): SessionState {
  const prev = s.subagents[id];
  const next: Subagent = prev ? { ...prev } : { id, index: 0, agent: "agent", status: "running", startedAt: now };
  for (const [k, v] of Object.entries(p)) if (v !== undefined) (next as Record<string, unknown>)[k] = v;
  if (subDone(next.status)) {
    next.endedAt ??= now;
    next.activity = undefined;
  }
  if (prev && (Object.keys(next) as (keyof Subagent)[]).every(k => next[k] === prev[k])) return s;
  return { ...s, subagents: { ...s.subagents, [id]: next } };
}

/** `AgentProgress` (progress frames, and `progress` inside `get_subagents` rows) → Subagent fields. */
function progressFields(pr: Record<string, unknown>, now: number): Partial<Subagent> {
  const out = Array.isArray(pr.recentOutput) ? pr.recentOutput.filter((l): l is string => typeof l === "string" && l.trim() !== "") : [];
  const durationMs = num(pr.durationMs);
  return {
    index: num(pr.index),
    agent: str(pr.agent),
    task: str(pr.task),
    description: str(pr.description),
    status: SUB_STATUS[str(pr.status) ?? ""],
    activity: str(pr.currentToolIntent) ?? str(pr.lastIntent) ?? str(pr.currentTool),
    lastOutput: out.at(-1),
    toolCount: num(pr.toolCount),
    tokens: num(pr.tokens),
    cost: num(pr.cost),
    durationMs,
    startedAt: durationMs != null ? now - durationMs : undefined,
  };
}

/** Merge `get_subagents` rows (`RpcSubagentSnapshot`). */
function applySubagents(s: SessionState, raw: unknown, now = Date.now()): SessionState {
  let next = s;
  for (const r of Array.isArray(raw) ? raw : []) {
    const id = isRec(r) ? str(r.id) : undefined;
    if (!isRec(r) || !id) continue;
    const fromProgress = isRec(r.progress) ? progressFields(r.progress, now) : {};
    delete fromProgress.startedAt; // keep the first-seen start time stable
    next = upsertSub(next, id, { ...fromProgress, index: num(r.index), agent: str(r.agent), description: str(r.description), task: str(r.task), status: SUB_STATUS[str(r.status) ?? ""] }, now);
  }
  return next;
}

function parseBtwTurn(r: unknown): BtwTurn | null {
  if (!isRec(r) || typeof r.question !== "string") return null;
  return { question: r.question, answer: str(r.answer) ?? "", status: (str(r.status) ?? "complete") as BtwStatus, error: str(r.error) };
}

function parseBtw(r: unknown): BtwRecord | null {
  const turn = parseBtwTurn(r);
  const id = isRec(r) ? str(r.id) : undefined;
  if (!turn || !isRec(r) || !id) return null;
  const followUps = (Array.isArray(r.followUps) ? r.followUps : []).flatMap(t => parseBtwTurn(t) ?? []);
  return { ...turn, id, followUps, updatedAt: num(r.updatedAt) ?? 0 };
}

export const btwLatest = (r: BtwRecord): BtwTurn => r.followUps.at(-1) ?? r;

function upsertBtw(s: SessionState, rec: BtwRecord): SessionState {
  const prev = s.btw.find(r => r.id === rec.id);
  const finished = prev != null && btwLatest(prev).status === "running" && btwLatest(rec).status !== "running";
  const btw = prev ? s.btw.map(r => (r.id === rec.id ? rec : r)) : [...s.btw, rec];
  return { ...s, btw, btwUnread: finished ? s.btwUnread + 1 : s.btwUnread };
}

function parseQueue(raw: unknown): Queue | undefined {
  if (!isRec(raw)) return undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { steering: list(raw.steering), followUp: list(raw.followUp), liveSteered: num(raw.liveSteered) ?? 0 };
}

/** omp's `ask` fields put context paragraphs before the question in `title`: blank-line separated blocks, question on the last line (`(N selected) ` prefix for checkbox fields). */
export function splitPrompt(title: string): { context: string[]; question: string; selected?: number } {
  const blocks = title.split(/\n[ \t]*\n/).map(b => b.replace(/^\n+|\s+$/g, "")).filter(Boolean);
  const lines = (blocks.pop() ?? "").split("\n");
  const last = lines.pop() ?? "";
  if (lines.length) blocks.push(lines.join("\n"));
  const m = /^\((\d+) selected\) /.exec(last);
  return m ? { context: blocks, question: last.slice(m[0].length), selected: Number(m[1]) } : { context: blocks, question: last };
}

/** Action rows carry a private-use icon glyph (U+F00C on "Done selecting"); show only the text. */
export const actionLabel = (label: string): string => label.replace(/^[\uE000-\uF8FF\s]+/, "");

export const isDoneRow = (label: string): boolean => actionLabel(label).endsWith("Done selecting");

/**
 * Next reply that moves an omp checkbox field toward `target` (a set of labels): the first marker row whose checked state
 * differs (omp toggles one per reply), else the Done row. `skip` is a label already sent that must not be re-sent.
 */
export function nextToggle(options: readonly string[], checked: readonly number[], target: ReadonlySet<string>, markable: number, skip?: string): string | undefined {
  for (let i = 0; i < markable; i++) {
    const o = options[i];
    if (o !== undefined && o !== skip && checked.includes(i) !== target.has(o)) return o;
  }
  return options.slice(markable).find(isDoneRow);
}

function parseDialog(f: RpcFrame): Dialog | null {
  const id = str(f.id);
  if (!id) return null;
  switch (f.method) {
    case "select": {
      const options = Array.isArray(f.options) ? f.options.filter((o): o is string => typeof o === "string") : [];
      const details = Array.isArray(f.optionDetails) ? f.optionDetails.map(d => (isRec(d) ? str(d.description) : undefined)) : [];
      const marker = f.selectionMarker === "radio" || f.selectionMarker === "checkbox" ? f.selectionMarker : undefined;
      const checked = Array.isArray(f.checkedIndices) ? f.checkedIndices.filter((n): n is number => typeof n === "number") : undefined;
      return { id, method: "select", title: str(f.title) ?? "Select", options, details, initialIndex: num(f.initialIndex), marker, checked, markable: num(f.markableCount) };
    }
    case "confirm":
      return { id, method: "confirm", title: str(f.title) ?? "Confirm", message: str(f.message) ?? "" };
    case "input":
      return { id, method: "input", title: str(f.title) ?? "Input", placeholder: str(f.placeholder) };
    case "editor":
      return { id, method: "editor", title: str(f.title) ?? "Edit", prefill: str(f.prefill), promptStyle: f.promptStyle === true ? true : undefined };
    case "ask": {
      const questions: AskQuestion[] = [];
      for (const q of Array.isArray(f.questions) ? f.questions : []) {
        if (!isRec(q) || typeof q.id !== "string") continue;
        const options = (Array.isArray(q.options) ? q.options : []).flatMap(o => (isRec(o) && typeof o.label === "string" ? [{ label: o.label, description: str(o.description), preview: str(o.preview) }] : []));
        questions.push({ id: q.id, question: str(q.question) ?? "", header: str(q.header), options, multi: q.multi === true, recommended: num(q.recommended) });
      }
      return { id, method: "ask", questions };
    }
    default:
      return null;
  }
}

/** Pure per-frame reducer. Side effects (refetching state) live in `onFrame`. */
export function reduce(s: SessionState, f: RpcFrame, now = Date.now()): SessionState {
  switch (f.type) {
    case "agent_start":
      return { ...s, isStreaming: true };
    case "agent_end":
      return { ...s, isStreaming: false };
    case "prompt_result": {
      const err = isRec(f.error) ? str(f.error.message) : undefined;
      const next = { ...s, isStreaming: false };
      return f.status === "error" ? addNotice(next, "error", err ?? "Prompt failed") : next;
    }
    case "message_start": {
      const m = isRec(f.message) ? f.message : {};
      if (m.role !== "assistant") return s;
      return { ...s, streaming: { messageId: str(f.messageId) ?? "", content: [], startedAt: now } };
    }
    case "message_update": {
      const ev = isRec(f.assistantMessageEvent) ? f.assistantMessageEvent : null;
      if (!ev) return s;
      const cur = s.streaming ?? { messageId: str(f.messageId) ?? "", content: [], startedAt: now };
      return { ...s, isStreaming: true, streaming: { ...cur, content: applyDelta(cur.content, ev, now) } };
    }
    case "message_end": {
      const msg = normalize(f.message);
      const streaming = s.streaming;
      const done = streaming && (!str(f.messageId) || streaming.messageId === f.messageId) ? null : streaming;
      if (!msg) return { ...s, streaming: done };
      const final = msg.role === "assistant" ? finishAssistant(msg, streaming) : msg;
      return { ...s, streaming: done, messages: [...s.messages, final], seq: s.seq + 1 };
    }
    case "tool_execution_start": {
      const id = str(f.toolCallId);
      if (!id) return s;
      const run: ToolRun = { id, name: str(f.toolName) ?? "tool", args: f.args, intent: str(f.intent), status: "running", startedAt: now };
      return { ...s, tools: { ...s.tools, [id]: run } };
    }
    case "tool_execution_update": {
      const id = str(f.toolCallId);
      const run = id ? s.tools[id] : undefined;
      if (!id || !run) return s;
      return { ...s, tools: { ...s.tools, [id]: { ...run, args: f.args ?? run.args, result: resultParts(f.partialResult) } } };
    }
    case "tool_execution_end": {
      const id = str(f.toolCallId);
      if (!id) return s;
      const run: ToolRun = s.tools[id] ?? { id, name: str(f.toolName) ?? "tool", args: undefined, status: "running", startedAt: now };
      const next: ToolRun = { ...run, status: f.isError === true ? "error" : "done", endedAt: now, result: resultParts(f.result) };
      return { ...s, tools: { ...s.tools, [id]: next } };
    }
    case "extension_ui_request": {
      if (f.method === "cancel") return { ...s, dialogs: s.dialogs.filter(d => d.id !== f.targetId) };
      if (f.method === "notify") {
        const level = f.notifyType === "error" || f.notifyType === "warning" ? f.notifyType : "info";
        return addNotice(s, level, str(f.message) ?? "");
      }
      const d = parseDialog(f);
      return d ? { ...s, dialogs: [...s.dialogs.filter(x => x.id !== d.id), d] } : s;
    }
    case "notice": {
      const level = f.level === "error" || f.level === "warning" ? f.level : "info";
      return addNotice(s, level, str(f.message) ?? "");
    }
    case "extension_error":
      return addNotice(s, "warning", `Extension error: ${str(f.error) ?? "unknown"}`);
    case "rpc_frame_error":
      return addNotice(s, "error", str(f.error) ?? "RPC frame error");
    case "auto_retry_start":
      return addNotice(s, "warning", `Retrying (${num(f.attempt) ?? "?"}/${num(f.maxAttempts) ?? "?"})…`);
    case "auto_retry_end":
      return f.success === false ? addNotice(s, "error", `Retry failed${str(f.finalError) ? `: ${str(f.finalError)}` : ""}`) : s;
    // manual_* also covers the server's idle compaction (server/rpc.ts), which no browser command started.
    case "auto_compaction_start":
    case "manual_compaction_start":
      return addNotice({ ...s, compacting: true }, "info", "Compacting context…");
    case "auto_compaction_end":
    case "manual_compaction_end": {
      const before = isRec(f.result) ? num(f.result.tokensBefore) : undefined;
      const failed = f.aborted === true || (f.skipped !== true && str(f.errorMessage) != null);
      const text = f.aborted === true ? "Compaction aborted" : f.skipped === true ? "Nothing to compact" : failed ? `Compaction failed: ${str(f.errorMessage)}` : `Context compacted${before != null ? ` (was ${before.toLocaleString()} tokens)` : ""}`;
      return addNotice({ ...s, compacting: false }, failed ? "warning" : "info", text);
    }
    case "queue_update":
      return { ...s, queue: parseQueue(f) ?? s.queue };
    case "available_commands_update":
      return { ...s, commands: parseCommands(f.commands) };
    case "session_info_update":
      return { ...s, sessionName: str(f.title) ?? s.sessionName };
    case "command_output": {
      const text = str(f.text);
      return text ? { ...s, messages: [...s.messages, { role: "note", label: "command", text }], seq: s.seq + 1 } : s;
    }
    case "subagent_lifecycle": {
      const p = isRec(f.payload) ? f.payload : undefined;
      const id = p ? str(p.id) : undefined;
      if (!p || !id) return s;
      return upsertSub(s, id, { index: num(p.index), agent: str(p.agent), description: str(p.description), status: SUB_STATUS[str(p.status) ?? ""] }, now);
    }
    case "subagent_progress": {
      const p = isRec(f.payload) ? f.payload : undefined;
      const pr = p && isRec(p.progress) ? p.progress : undefined;
      const id = pr ? str(pr.id) : undefined;
      return pr && id ? upsertSub(s, id, progressFields(pr, now), now) : s;
    }
    case "goal_updated":
      return { ...s, goal: parseGoal(f.goal) };
    case "btw_record": {
      const rec = parseBtw(f.record);
      return rec ? upsertBtw(s, rec) : s;
    }
    case "btw_delta": {
      const id = str(f.recordId);
      const delta = str(f.delta);
      if (!id || !delta) return s;
      return {
        ...s,
        btw: s.btw.map(r => {
          if (r.id !== id) return r;
          if (!r.followUps.length) return { ...r, answer: r.answer + delta };
          return { ...r, followUps: r.followUps.map((t, i) => (i === r.followUps.length - 1 ? { ...t, answer: t.answer + delta } : t)) };
        }),
      };
    }
    default:
      return s;
  }
}

function parseCommands(raw: unknown): SlashCommand[] {
  if (!Array.isArray(raw)) return [];
  const out: SlashCommand[] = [];
  for (const c of raw) {
    if (!isRec(c) || typeof c.name !== "string") continue;
    out.push({ name: c.name.startsWith("/") ? c.name : `/${c.name}`, description: str(c.description) });
  }
  return out;
}

// ───────────────────────────── connection ─────────────────────────────

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
const pending = new Map<string, Pending>();
let ws: WebSocket | null = null;
let attempt = 0;
let retryTimer: number | undefined;
let reqSeq = 0;
const waiters: (() => void)[] = [];

const rid = () => `r${++reqSeq}`;

function send(msg: ClientMsg): boolean {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}

function whenOpen(timeoutMs = 5000): Promise<void> {
  if (ws?.readyState === WebSocket.OPEN) return Promise.resolve();
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const t = window.setTimeout(() => reject(new Error("Not connected to the Anvil server")), timeoutMs);
  waiters.push(() => (clearTimeout(t), resolve()));
  return promise;
}

function request(msg: Extract<ClientMsg, { reqId: string }>): Promise<unknown> {
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  pending.set(msg.reqId, { resolve, reject });
  if (!send(msg)) {
    pending.delete(msg.reqId);
    reject(new Error("Not connected to the Anvil server"));
  }
  return promise;
}

/** Send any omp RpcCommand (no `id`). Resolves with response `data`; rejects with the omp error text on `ok:false`. */
export function sendCmd(key: string, cmd: RpcFrame): Promise<unknown> {
  return request({ t: "cmd", key, reqId: rid(), cmd });
}

/** Answer an `extension_ui_request`. `response` = `{id, value}` | `{id, confirmed}` | `{id, cancelled:true}` | `{id, answers}`. */
export function sendUi(key: string, response: { id: string } & Record<string, unknown>) {
  haptic(response.cancelled === true || response.confirmed === false ? "warn" : "success");
  send({ t: "ui", key, response: { type: "extension_ui_response", ...response } });
  patch(key, s => ({ ...s, dialogs: s.dialogs.filter(d => d.id !== response.id) }));
}

/** Options are the WebSocket `open` message minus transport fields (see ClientMsg in protocol.ts). */
export async function openSession(o: Omit<Extract<ClientMsg, { t: "open" }>, "t" | "reqId">): Promise<string> {
  await whenOpen();
  const key = (await request({ t: "open", reqId: rid(), ...o })) as string;
  patch(key, s => ({ ...s, approvalMode: o.approvalMode }));
  void hydrate(key);
  go({ kind: "live", key });
  return key;
}

export const notify = (key: string, level: Notice["level"], text: string) => patch(key, s => addNotice(s, level, text));

let viewNow: View = { kind: "home" };
/** App reports the current view: a finished run skips the toast when you are already looking at it, and the server
 * skips the phone push for a chat open in a visible tab. */
export const trackView = (v: View) => {
  viewNow = v;
  reportPresence();
};

function reportPresence() {
  send({ t: "presence", key: viewNow.kind === "live" ? viewNow.key : undefined, visible: document.visibilityState === "visible" });
}

/** Push notification target: the live chat if it still runs (keys die with a server restart), else its saved file. */
export type OpenTarget = { key?: string; file?: string; cwd?: string; view?: string };
export async function openTarget(t: OpenTarget) {
  if (t.view === "meetings" || t.view === "calendar") return go({ kind: t.view });
  await Promise.race([firstLive.promise, new Promise(r => setTimeout(r, 5000))]);
  const live = (t.key && liveList.find(l => l.key === t.key)) || (t.file ? liveList.find(l => l.sessionFile === t.file) : undefined);
  if (live) go({ kind: "live", key: live.key });
  else if (t.file && t.cwd) go({ kind: "file", path: t.file, cwd: t.cwd });
}

function notifyDone(key: string, f: RpcFrame) {
  const watching = !document.hidden && viewNow.kind === "live" && viewNow.key === key;
  if (watching) haptic(f.status === "error" ? "error" : "success");
  if (f.status === "error" || document.hidden || watching) return; // hidden tab: the server's push covers it
  const title = liveList.find(l => l.key === key)?.title ?? "omp";
  let text = "";
  for (const m of sessions.get(key)?.messages.slice().reverse() ?? []) {
    if (m.role !== "assistant") continue;
    text = m.content.map(b => (b.type === "text" ? b.text : "")).join(" ").replace(/\s+/g, " ").trim().slice(0, 100);
    break;
  }
  toast({ title: `${title} finished`, description: text || undefined, action: { label: "Open", run: () => go({ kind: "live", key }) }, duration: 8000 });
}

export function closeSession(key: string) {
  send({ t: "close", key });
  sessions.delete(key);
  emit();
}

/** Called by a view that shows `key`: hydrates once if nothing has loaded it yet. */
export function attachSession(key: string) {
  if (!sessions.get(key)?.hydrated) void hydrate(key);
}

function onMessage(raw: string) {
  let m: ServerMsg;
  try {
    m = JSON.parse(raw) as ServerMsg;
  } catch {
    return;
  }
  switch (m.t) {
    case "live":
      liveList = m.sessions;
      firstLive.resolve();
      emit();
      return;
    case "terminal":
      terminalSessions = m.sessions;
      emit();
      return;
    case "opened":
      pending.get(m.reqId)?.resolve(m.key);
      pending.delete(m.reqId);
      return;
    case "res": {
      const p = pending.get(m.reqId);
      pending.delete(m.reqId);
      if (!p) return;
      if (m.ok) p.resolve(m.data);
      else p.reject(new Error(m.error ?? "Command failed"));
      return;
    }
    case "frame":
      onFrame(m.key, m.frame);
      return;
    case "exit":
      patch(m.key, s => ({ ...s, isStreaming: false, streaming: null, exit: { code: m.code, stderr: m.stderr } }));
      return;
    case "error": {
      const p = m.reqId ? pending.get(m.reqId) : undefined;
      if (m.reqId) pending.delete(m.reqId);
      p?.reject(new Error(m.error));
      return;
    }
  }
}

const REFRESH_ON: Record<string, true> = { prompt_result: true, agent_end: true, config_update: true, model_changed: true, thinking_level_changed: true, todo_auto_clear: true, auto_compaction_end: true, manual_compaction_end: true, session_info_update: true };
const refreshTimers = new Map<string, number>();

function onFrame(key: string, f: RpcFrame) {
  patch(key, s => reduce(s, f));
  if (f.type === "prompt_result") notifyDone(key, f);
  if (REFRESH_ON[f.type] || (f.type === "tool_execution_end" && /todo/i.test(String(f.toolName)))) {
    clearTimeout(refreshTimers.get(key));
    refreshTimers.set(key, window.setTimeout(() => void refresh(key), 250));
  }
}

function connect() {
  clearTimeout(retryTimer);
  const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    attempt = 0;
    connected = true;
    send({ t: "hello" });
    reportPresence();
    for (const w of waiters.splice(0)) w();
    for (const key of sessions.keys()) void hydrate(key);
    emit();
  };
  sock.onmessage = e => onMessage(String(e.data));
  sock.onclose = () => {
    if (ws !== sock) return;
    connected = false;
    for (const p of pending.values()) p.reject(new Error("Connection lost"));
    pending.clear();
    emit();
    retryTimer = window.setTimeout(connect, Math.min(8000, 500 * 2 ** attempt++));
  };
  sock.onerror = () => sock.close();
}

if (typeof window !== "undefined") {
  connect();
  // Phones freeze background sockets: reconnect right away when the tab returns.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ws?.readyState !== WebSocket.OPEN && ws?.readyState !== WebSocket.CONNECTING) connect();
    reportPresence();
  });
}

// ───────────────────────────── hydration ─────────────────────────────

const hydrating = new Set<string>();
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

async function refresh(key: string) {
  const [state, stats] = await Promise.allSettled([sendCmd(key, { type: "get_state" }), sendCmd(key, { type: "get_session_stats" })]);
  patch(key, s => {
    let next = s;
    if (state.status === "fulfilled" && isRec(state.value)) next = applyState(next, state.value);
    if (stats.status === "fulfilled" && isRec(stats.value)) {
      const cu = isRec(stats.value.contextUsage) ? stats.value.contextUsage : undefined;
      next = {
        ...next,
        cost: num(stats.value.cost) ?? next.cost,
        contextPercent: cu ? num(cu.percent) ?? next.contextPercent : next.contextPercent,
        contextTokens: cu ? num(cu.tokens) ?? next.contextTokens : next.contextTokens,
        contextWindow: cu ? num(cu.contextWindow) ?? next.contextWindow : next.contextWindow,
      };
    }
    return next;
  });
}

async function pageMessages(key: string): Promise<Msg[]> {
  const out: Msg[] = [];
  let cursor: string | undefined;
  for (;;) {
    const data = await sendCmd(key, cursor ? { type: "get_messages_page", limit: 256, cursor } : { type: "get_messages_page", limit: 256 });
    if (!isRec(data)) break;
    for (const raw of Array.isArray(data.messages) ? data.messages : []) {
      const m = normalize(raw);
      if (m) out.push(m);
    }
    cursor = str(data.nextCursor);
    if (!cursor) break;
  }
  return out;
}

/** (Re)load everything for a session. `get_messages_page` needs an idle session, so retry while omp reports it busy. */
async function hydrate(key: string) {
  if (hydrating.has(key)) return;
  hydrating.add(key);
  try {
    await refresh(key);
    void sendCmd(key, { type: "get_available_commands" }).then(d => isRec(d) && patch(key, s => ({ ...s, commands: parseCommands(d.commands) }))).catch(() => {});
    void sendCmd(key, { type: "get_available_thinking_levels" })
      .then(d => isRec(d) && Array.isArray(d.levels) && patch(key, s => ({ ...s, levels: (d.levels as unknown[]).filter((l): l is string => typeof l === "string") })))
      .catch(() => {});
    // 'progress' is the cheapest level that carries per-subagent status, tool activity, tokens and cost; messages come on demand.
    void sendCmd(key, { type: "set_subagent_subscription", level: "progress" })
      .then(() => sendCmd(key, { type: "get_subagents" }))
      .then(d => isRec(d) && patch(key, s => applySubagents(s, d.subagents)))
      .catch(() => {});
    void sendCmd(key, { type: "get_btw_history" })
      .then(d => isRec(d) && Array.isArray(d.records) && patch(key, s => ({ ...s, btw: (d.records as unknown[]).flatMap(r => parseBtw(r) ?? []).sort((a, b) => a.updatedAt - b.updatedAt) })))
      .catch(() => {});
    for (let tries = 0; tries < 20; tries++) {
      const seq = sessions.get(key)?.seq ?? 0;
      try {
        const messages = await pageMessages(key);
        if ((sessions.get(key)?.seq ?? 0) !== seq) continue; // a message landed mid-paging; re-read
        patch(key, s => ({ ...s, messages, hydrated: true }));
        return;
      } catch (e) {
        const msg = errText(e);
        if (!/busy|changing/i.test(msg) && !/stale/i.test(msg)) {
          patch(key, s => addNotice({ ...s, hydrated: true }, "error", `Could not load history: ${msg}`));
          return;
        }
        patch(key, s => ({ ...s, hydrated: true }));
        await wait(1500);
      }
    }
  } catch (e) {
    // connection dropped mid-hydrate; onopen re-hydrates every known session
    patch(key, s => addNotice(s, "warning", errText(e)));
  } finally {
    hydrating.delete(key);
  }
}

// ───────────────────────────── message / context actions ─────────────────────────────

/** `get_entries` has the ids the transcript lacks; fetched per action so it is always current (branch/fork/compaction change it). */
async function userEntry(key: string, index: number) {
  const d = await sendCmd(key, { type: "get_entries" });
  const entries = isRec(d) && Array.isArray(d.entries) ? d.entries : [];
  return findUser(sessions.get(key)?.messages ?? [], index, branchUsers(entries, isRec(d) ? str(d.leafId) ?? null : null));
}

/** `branch` moves the session onto a new file that ends before `messages[index]`; reload the transcript and return that message's text. */
async function branchBefore(key: string, index: number): Promise<string> {
  const r = await sendCmd(key, { type: "branch", entryId: (await userEntry(key, index)).entryId });
  if (!isRec(r) || r.cancelled === true) throw new Error("Branch was cancelled");
  await hydrate(key);
  return str(r.text) ?? "";
}

/** Edit & resend: returns the text to put back in the composer. */
export const editMessage = branchBefore;

/** Re-run the last turn: branch before its user message, then send that message again (images included). */
export async function regenerate(key: string, assistantIndex: number) {
  const msgs = sessions.get(key)?.messages ?? [];
  let i = assistantIndex;
  while (i >= 0 && msgs[i]?.role !== "user") i--;
  const m = msgs[i];
  if (m?.role !== "user") throw new Error("No user message before this reply");
  const message = await branchBefore(key, i);
  const images = m.content.filter(p => p.type === "image");
  await sendCmd(key, { type: "prompt", message, ...(images.length ? { images } : {}) });
}

/** Fork keeps the whole turn (message + reply) in a new session file; this process now owns that file. */
export async function forkMessage(key: string, index: number) {
  const r = await sendCmd(key, { type: "fork", entryId: (await userEntry(key, index)).turnEnd });
  if (isRec(r) && r.cancelled === true) throw new Error("Fork was cancelled");
  const st = await sendCmd(key, { type: "get_state" });
  await hydrate(key);
  const file = isRec(st) ? str(st.sessionFile) : undefined;
  notify(key, "info", `Forked: this chat now continues in a new session${file ? ` (${file.split(/[\\/]/).pop()})` : ""}. The original is unchanged.`);
}

/** Progress and result notices come from the manual_compaction_* frames. */
export async function compactNow(key: string) {
  patch(key, s => ({ ...s, compacting: true }));
  try {
    await sendCmd(key, { type: "compact" });
  } finally {
    patch(key, s => ({ ...s, compacting: false }));
    void refresh(key);
  }
}

export async function setAutoCompaction(key: string, enabled: boolean) {
  await sendCmd(key, { type: "set_auto_compaction", enabled });
  patch(key, s => ({ ...s, autoCompaction: enabled }));
}

/** Summarizes the chat into a new session; this process continues there. */
export async function handoff(key: string) {
  patch(key, s => ({ ...s, compacting: true }));
  try {
    const r = await sendCmd(key, { type: "handoff" });
    await hydrate(key);
    const path = isRec(r) ? str(r.savedPath) : undefined;
    notify(key, "info", r ? `Handoff done: chat continues in a new session${path ? `, summary saved to ${path}` : ""}` : "Handoff produced no new session");
  } finally {
    patch(key, s => ({ ...s, compacting: false }));
    void refresh(key);
  }
}

// ───────────────────────────── shell, goal, side questions ─────────────────────────────

/** `!cmd` in the composer: RPC `bash {command}`. The response carries the whole result, which becomes a bash row in the transcript. */
export async function runBash(key: string, command: string) {
  patch(key, s => ({ ...s, bash: { command } }));
  try {
    const r = await sendCmd(key, { type: "bash", command });
    const d = isRec(r) ? r : {};
    const msg: Msg = { role: "bash", command, output: str(d.output) ?? "", exitCode: num(d.exitCode), cancelled: d.cancelled === true };
    patch(key, s => ({ ...s, bash: null, messages: [...s.messages, msg], seq: s.seq + 1 }));
  } catch (e) {
    patch(key, s => addNotice({ ...s, bash: null }, "error", errText(e)));
  }
}

/** RPC `goal`. Rejects with omp's error text (e.g. `Goal mode is disabled (goal.enabled).`). */
export async function goalOp(key: string, op: "get" | "create" | "pause" | "resume" | "drop", args: { objective?: string; token_budget?: number } = {}) {
  const r = await sendCmd(key, { type: "goal", op, ...args });
  if (isRec(r)) patch(key, s => ({ ...s, goal: parseGoal(r.goal) }));
}

export const askBtw = (key: string, question: string) => sendCmd(key, { type: "btw", question });
export const cancelBtw = (key: string, recordId: string) => sendCmd(key, { type: "btw_cancel", recordId });
export const markBtwRead = (key: string) => patch(key, s => (s.btwUnread ? { ...s, btwUnread: 0 } : s));

/** Fast / slow mode and cache warming. The response is authoritative; get_state refreshes the rest. */
export async function setFastMode(key: string, enabled: boolean) {
  const r = await sendCmd(key, { type: "set_fast_mode", enabled });
  patch(key, s => ({ ...s, fastMode: isRec(r) && typeof r.enabled === "boolean" ? r.enabled : enabled }));
}

export async function setSlowMode(key: string, enabled: boolean) {
  const r = await sendCmd(key, { type: "set_slow_mode", enabled });
  patch(key, s => ({ ...s, slowMode: isRec(r) && typeof r.enabled === "boolean" ? r.enabled : enabled }));
}

export async function setCacheWarming(key: string, mode: CacheWarming) {
  await sendCmd(key, { type: "set_cache_warming", mode });
  patch(key, s => ({ ...s, cacheWarming: mode }));
}
