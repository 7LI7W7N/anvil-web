import { diffDetails } from "../workspace/diff";
import { isRec, str } from "../lib/util";

// Typed view of omp AgentMessages. omp frames are `unknown` at the wire; everything is narrowed once, here.

export type Part = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type TextBlock = { type: "text"; text: string };
/** `ms` = thinking duration, stamped by the live reducer; `live` = block is still streaming. */
export type ThinkingBlock = { type: "thinking"; thinking: string; ms?: number; startedAt?: number; live?: boolean };
export type CallBlock = {
  type: "toolCall";
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  intent?: string;
  /** Streaming only: raw partial JSON of the arguments, name unknown until `toolcall_end`. */
  json?: string;
  live?: boolean;
};
export type ImageBlock = { type: "image"; data: string; mimeType: string };

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

function usageOf(raw: unknown): Usage | undefined {
  if (!isRec(raw)) return undefined;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const u = { input: n(raw.input), output: n(raw.output), cacheRead: n(raw.cacheRead), cacheWrite: n(raw.cacheWrite) };
  return u.input + u.output + u.cacheRead + u.cacheWrite > 0 ? u : undefined;
}
export type Block = TextBlock | ThinkingBlock | CallBlock | ImageBlock;

export type UserMsg = { role: "user"; content: Part[] };
export type AssistantMsg = {
  role: "assistant";
  content: Block[];
  stopReason?: string;
  errorMessage?: string;
  model?: string;
  /** Provider-reported tokens of the request this message answered (context as the model saw it) plus its own output. */
  usage?: Usage;
};
/** `details`: trimmed edit-result details (see diffDetails); oldText/newText and the rest of omp's details are dropped. */
export type ToolResultMsg = { role: "toolResult"; toolCallId: string; toolName: string; content: Part[]; isError: boolean; details?: unknown };
export type BashMsg = { role: "bash"; command: string; output: string; exitCode?: number; cancelled: boolean };
export type NoteMsg = { role: "note"; label: string; text: string };
export type Msg = UserMsg | AssistantMsg | ToolResultMsg | BashMsg | NoteMsg;

function parts(content: unknown): Part[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  const out: Part[] = [];
  for (const p of content) {
    if (!isRec(p)) continue;
    if (p.type === "text" && typeof p.text === "string") out.push({ type: "text", text: p.text });
    else if (p.type === "image" && typeof p.data === "string") out.push({ type: "image", data: p.data, mimeType: str(p.mimeType) ?? "image/png" });
  }
  return out;
}

export function blocks(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  const out: Block[] = [];
  for (const b of content) {
    if (!isRec(b)) continue;
    if (b.type === "text") out.push({ type: "text", text: str(b.text) ?? "" });
    else if (b.type === "thinking" || b.type === "redactedThinking")
      out.push({ type: "thinking", thinking: str(b.thinking) ?? "", ms: typeof b.ms === "number" ? b.ms : undefined });
    else if (b.type === "toolCall")
      out.push({ type: "toolCall", id: str(b.id) ?? "", name: str(b.name) ?? "tool", arguments: isRec(b.arguments) ? b.arguments : {}, intent: str(b.intent) });
    else if (b.type === "image" && typeof b.data === "string") out.push({ type: "image", data: b.data, mimeType: str(b.mimeType) ?? "image/png" });
  }
  return out;
}

export function normalize(raw: unknown): Msg | null {
  if (!isRec(raw)) return null;
  switch (raw.role) {
    case "user":
      return { role: "user", content: parts(raw.content) };
    case "assistant":
      return { role: "assistant", content: blocks(raw.content), stopReason: str(raw.stopReason), errorMessage: str(raw.errorMessage), model: str(raw.model), usage: usageOf(raw.usage) };
    case "toolResult":
      return { role: "toolResult", toolCallId: str(raw.toolCallId) ?? "", toolName: str(raw.toolName) ?? "tool", content: parts(raw.content), isError: raw.isError === true, details: diffDetails(raw.details) };
    case "bashExecution":
      return { role: "bash", command: str(raw.command) ?? "", output: str(raw.output) ?? "", exitCode: typeof raw.exitCode === "number" ? raw.exitCode : undefined, cancelled: raw.cancelled === true };
    case "developer":
    case "system":
      return null;
    default: {
      const text = parts(raw.content).map(p => (p.type === "text" ? p.text : "")).join("\n").trim();
      const role = str(raw.role);
      return role && text ? { role: "note", label: role, text } : null;
    }
  }
}

export const textOf = (content: readonly Part[]): string => content.map(p => (p.type === "text" ? p.text : "")).join("\n");

/** Result of a tool run as shown in the UI: omp `AgentToolResult` ({content, details}) or a ToolResultMsg. */
export function resultParts(result: unknown): Part[] {
  if (typeof result === "string") return [{ type: "text", text: result }];
  if (isRec(result)) return parts(result.content);
  return [];
}
