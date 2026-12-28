import { Check, Copy, GitFork, Pencil, RefreshCw } from "lucide-react";
import { isValidElement, memo, useMemo, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import CallChip, { type CallChipIcon, type CallChipStatus } from "../components/reactbits/CallChip/CallChip";
import ThoughtLine from "../components/reactbits/ThoughtLine/ThoughtLine";
import type { Streaming, ToolRun } from "../lib/live";
import { ICON, MsgFrame, useCopy } from "./MessageActions";
import { textOf, type AssistantMsg, type BashMsg, type Block, type CallBlock, type Msg, type Part, type ThinkingBlock, type ToolResultMsg } from "./model";
import type { Citation } from "../components/reactbits/SourceStack/SourceStack";
import { SourcesBar, sourcesByMessage } from "./Sources";
import { isRec } from "../lib/util";
import { ToolBody, ToolEnvContext, buildHistory, type ToolEnv } from "./tools";

/** Live-session message actions; `i` is the index into `messages`. Absent for read-only transcripts (copy only). */
export type MsgActions = { busy: boolean; edit(i: number): void; fork?(i: number): void; regenerate(i: number): void };

const nodeText = (n: ReactNode): string =>
  typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(nodeText).join("") : isValidElement<{ children?: ReactNode }>(n) ? nodeText(n.props.children) : "";

function CodeBlock({ children }: { children: ReactNode }) {
  const [copied, copy] = useCopy();
  return (
    <div className="reveal relative my-[1em] max-w-full">
      <pre className="max-w-full overflow-x-auto border border-[var(--shell-border)] bg-bg px-4 py-3 font-code text-[13.5px] leading-[1.6]">{children}</pre>
      <button
        type="button"
        aria-label="Copy code"
        title="Copy code"
        onClick={() => copy(nodeText(children).replace(/\n$/, ""))}
        className="reveal-item cursor-target absolute top-1 right-1 grid h-7 w-7 place-items-center border border-line bg-raised text-muted outline-none hover:text-fg focus-visible:text-fg [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
      >
        {copied ? <Check {...ICON} /> : <Copy {...ICON} />}
      </button>
    </div>
  );
}

// ───────────────────────────── markdown ─────────────────────────────

// Typography for these elements lives in `.prose-anvil` (styles.css); only behaviour is overridden here.
const mdComponents: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener" className="cursor-target">
      {children}
    </a>
  ),
  // Remote images in model output would let a prompt injection ping arbitrary hosts; show them as links.
  img: ({ src, alt }) => (
    <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer noopener">
      {alt || "image"}
    </a>
  ),
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
};

export const Prose = memo(function Prose({ text }: { text: string }) {
  return (
    <div className="prose-anvil min-w-0 break-words">
      <Markdown remarkPlugins={[remarkGfm]} components={mdComponents}>
        {text}
      </Markdown>
    </div>
  );
});

// ───────────────────────────── tool calls ─────────────────────────────

const ICONS: Record<string, CallChipIcon> = {
  bash: "terminal",
  eval: "terminal",
  python: "terminal",
  ssh: "terminal",
  read: "file",
  grep: "search",
  glob: "search",
  find: "search",
  search: "search",
  ast_grep: "search",
  web_search: "search",
  lsp: "search",
  edit: "edit",
  write: "edit",
  ast_edit: "edit",
  notebook: "edit",
  todo_write: "edit",
};
const ARG_KEYS = ["command", "path", "file_path", "pattern", "query", "url", "description", "prompt", "task", "name"];
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 70);

export function summarizeArgs(args: unknown): string {
  if (typeof args === "string") return oneLine(args);
  if (!isRec(args)) return "";
  for (const k of ARG_KEYS) {
    const v = args[k];
    if (typeof v === "string" && v.trim()) return oneLine(v);
  }
  for (const v of Object.values(args)) if (typeof v === "string" && v.trim()) return oneLine(v);
  return "";
}

const IMG_OK = /^image\/(png|jpe?g|gif|webp)$/;

type CallProps = {
  name: string;
  args: unknown;
  /** Id of the tool call, for the change history of its file. */
  callId?: string;
  intent?: string;
  partialJson?: string;
  status: CallChipStatus;
  timed: boolean;
  result?: readonly Part[];
  details?: unknown;
  /** Known exit code of a `!cmd` row. */
  exitCode?: number;
};

export function ToolCallView({ name, args, callId, intent, partialJson, status, timed, result, details, exitCode }: CallProps) {
  const [open, setOpen] = useState(false);
  const argument = intent || summarizeArgs(args);
  return (
    <div className="max-w-full">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="cursor-target block max-w-full text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center">
        <CallChip
          icon={ICONS[name] ?? "file"}
          name={name || "tool"}
          argument={argument}
          status={status}
          expectedMs={3000}
          size={30}
          radius={0}
          showTimer={timed}
          color="var(--color-fg)"
          surfaceColor="var(--color-raised)"
          progressColor="var(--color-accent)"
          doneColor="var(--color-ok)"
          errorColor="var(--color-err)"
          className="max-w-full [&>span:nth-child(4)]:min-w-0 [&>span:nth-child(4)]:truncate"
        />
      </button>
      {open ? (
        <div className="mt-1.5 ml-1 space-y-2 border-l border-line pl-3">
          <ToolBody name={name} args={args} callId={callId} partialJson={partialJson} status={status} result={result} details={details} exitCode={exitCode} />
        </div>
      ) : null}
    </div>
  );
}

function callStatus(run: ToolRun | undefined, result: ToolResultMsg | undefined, settled: boolean): CallChipStatus {
  if (run) return run.status === "running" ? "running" : run.status;
  if (result) return result.isError ? "error" : "done";
  return settled ? "error" : "running";
}

function CallView({ call, tools, results, settled }: { call: CallBlock; tools: Record<string, ToolRun>; results: ReadonlyMap<string, ToolResultMsg>; settled: boolean }) {
  const run = tools[call.id];
  const result = results.get(call.id);
  return (
    <ToolCallView
      name={call.name || run?.name || (call.live ? "tool…" : "tool")}
      callId={call.id}
      args={run?.args ?? call.arguments}
      intent={call.intent ?? run?.intent}
      partialJson={call.live ? call.json : undefined}
      status={call.live ? "running" : callStatus(run, result, settled)}
      timed={!!run}
      result={run?.result?.length ? run.result : result?.content}
      details={result?.details}
    />
  );
}

// ───────────────────────────── thinking ─────────────────────────────

function ThinkingView({ block }: { block: ThinkingBlock }) {
  const live = block.live === true;
  // Open while streaming, folded when finished. Tracked by "live" transitions during render, not an effect.
  const [open, setOpen] = useState(live);
  const [wasLive, setWasLive] = useState(live);
  if (wasLive !== live) {
    setWasLive(live);
    setOpen(live);
  }
  const timed = live || block.ms != null;
  return (
    <div className="max-w-full">
      <button type="button" aria-expanded={open} disabled={!block.thinking} onClick={() => setOpen(o => !o)} className="cursor-target block max-w-full text-left text-muted outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center">
        <ThoughtLine
          collapsible={false}
          working={live}
          label="Thinking…"
          doneLabel={timed ? "Thought for" : "Thought"}
          showTimer={timed}
          elapsed={!live && block.ms != null ? block.ms / 1000 : undefined}
          fontSize={13}
          color="var(--color-muted)"
          glyphColor="var(--color-accent-soft)"
        />
      </button>
      {open && block.thinking ? <div className="mt-1.5 ml-1 max-h-72 overflow-y-auto border-l border-line pl-3 text-[14px] leading-[1.6] whitespace-pre-wrap break-words text-muted">{block.thinking}</div> : null}
    </div>
  );
}

// ───────────────────────────── rows ─────────────────────────────

function UserRow({ parts }: { parts: readonly Part[] }) {
  const text = parts.map(p => (p.type === "text" ? p.text : "")).join("\n");
  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] min-w-0 border border-accent/30 bg-accent/15 px-3.5 py-2 text-[16px] leading-[1.6] text-fg break-words whitespace-pre-wrap">
        {text}
        {parts.map((p, i) => (p.type === "image" && IMG_OK.test(p.mimeType) ? <img key={i} alt="" src={`data:${p.mimeType};base64,${p.data}`} className="mt-2 max-h-48 max-w-full" /> : null))}
      </div>
    </div>
  );
}

function BlocksView({ content, tools, results, settled }: { content: readonly Block[]; tools: Record<string, ToolRun>; results: ReadonlyMap<string, ToolResultMsg>; settled: boolean }) {
  const out: ReactNode[] = [];
  content.forEach((b, i) => {
    if (b.type === "text") {
      if (b.text.trim()) out.push(<Prose key={i} text={b.text} />);
    } else if (b.type === "thinking") out.push(<ThinkingView key={i} block={b} />);
    else if (b.type === "toolCall") out.push(<CallView key={b.id || i} call={b} tools={tools} results={results} settled={settled} />);
    else if (IMG_OK.test(b.mimeType)) out.push(<img key={i} alt="" src={`data:${b.mimeType};base64,${b.data}`} className="max-h-72 max-w-full border border-line" />);
  });
  return <>{out}</>;
}

function AssistantRow({ msg, tools, results, settled, sources }: { msg: AssistantMsg; tools: Record<string, ToolRun>; results: ReadonlyMap<string, ToolResultMsg>; settled: boolean; sources?: readonly Citation[] }) {
  const failed = msg.stopReason === "error" || msg.stopReason === "aborted";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <BlocksView content={msg.content} tools={tools} results={results} settled={settled} />
      {sources?.length ? <SourcesBar sources={sources} /> : null}
      {failed ? (
        <p role="alert" className={`font-mono text-xs ${msg.stopReason === "error" ? "text-err" : "text-warn"}`}>
          {msg.stopReason === "aborted" ? "Aborted" : "Error"}
          {msg.errorMessage ? `: ${msg.errorMessage}` : ""}
        </p>
      ) : null}
    </div>
  );
}

function BashRow({ msg }: { msg: BashMsg }) {
  return <ToolCallView name="bash" args={{ command: msg.command }} status={msg.cancelled || (msg.exitCode ?? 0) !== 0 ? "error" : "done"} timed={false} exitCode={msg.exitCode} result={[{ type: "text", text: msg.output }]} />;
}

type RowProps = { msg: Msg; index: number; lastAssistant: boolean; actions?: MsgActions; results: ReadonlyMap<string, ToolResultMsg>; tools: Record<string, ToolRun>; settled: boolean; sources?: readonly Citation[] };

const Row = memo(
  function Row({ msg, index, lastAssistant, actions, results, tools, settled, sources }: RowProps) {
    switch (msg.role) {
      case "user": {
        const text = textOf(msg.content);
        const row = <UserRow parts={msg.content} />;
        if (!text.trim()) return row;
        return (
          <MsgFrame
            end
            anchor={index}
            copy={text}
            items={
              actions
                ? [
                    { key: "edit", label: "Edit & resend", icon: <Pencil {...ICON} />, run: () => actions.edit(index), disabled: actions.busy, title: actions.busy ? "Wait for the reply to finish" : "Edit & resend" },
                    ...(actions.fork ? [{ key: "fork", label: "Fork from here", icon: <GitFork {...ICON} />, run: () => actions.fork?.(index), disabled: actions.busy, title: actions.busy ? "Wait for the reply to finish" : "Fork from here" }] : []),
                  ]
                : []
            }
          >
            {row}
          </MsgFrame>
        );
      }
      case "assistant": {
        const row = <AssistantRow msg={msg} tools={tools} results={results} settled={settled} sources={sources} />;
        const text = msg.content.flatMap(b => (b.type === "text" && b.text.trim() ? [b.text] : [])).join("\n\n");
        if (!text) return row;
        const regen = actions && lastAssistant;
        return (
          <MsgFrame
            copy={text}
            read={text}
            items={regen ? [{ key: "regen", label: "Regenerate", icon: <RefreshCw {...ICON} />, run: () => actions.regenerate(index), disabled: actions.busy, title: actions.busy ? "Wait for the reply to finish" : "Regenerate" }] : []}
          >
            {row}
          </MsgFrame>
        );
      }
      case "bash":
        return <BashRow msg={msg} />;
      case "note":
        return (
          <div className="max-w-full border border-line bg-surface px-3 py-2 font-mono text-xs leading-snug whitespace-pre-wrap break-words text-muted">
            <span className="eyebrow mr-2">{msg.label}</span>
            {msg.text}
          </div>
        );
      case "toolResult":
        return null; // folded into its CallChip (orphans are rendered by Transcript)
    }
  },
  (a, b) => {
    if (a.msg !== b.msg || a.settled !== b.settled || a.actions !== b.actions || a.index !== b.index || a.lastAssistant !== b.lastAssistant) return false;
    if (a.sources?.length !== b.sources?.length || a.sources?.some((s, i) => s.href !== b.sources?.[i]?.href)) return false;
    if (a.msg.role !== "assistant") return true;
    let unresolved = false;
    for (const blk of a.msg.content) {
      if (blk.type !== "toolCall") continue;
      if (a.results.get(blk.id) !== b.results.get(blk.id)) return false;
      if (!b.results.get(blk.id)) unresolved = true;
    }
    return !unresolved || a.tools === b.tools;
  },
);

const PAGE = 200;

/** `cwd` is the session's folder: bash windows name it, and the File view of an edit reads files from it. */
export function Transcript({ messages, tools, streaming, settled, actions, cwd }: { messages: readonly Msg[]; tools: Record<string, ToolRun>; streaming?: Streaming | null; settled: boolean; actions?: MsgActions; cwd?: string }) {
  const [shown, setShown] = useState(PAGE);
  const [files] = useState<ToolEnv["files"]>(() => new Map());
  const { results, orphans, env } = useMemo(() => {
    const results = new Map<string, ToolResultMsg>();
    const called = new Set<string>();
    for (const m of messages) {
      if (m.role === "toolResult") results.set(m.toolCallId, m);
      else if (m.role === "assistant") for (const b of m.content) if (b.type === "toolCall") called.add(b.id);
    }
    const orphans = new Set<Msg>();
    for (const [id, m] of results) if (!called.has(id)) orphans.add(m);
    const env: ToolEnv = { cwd: cwd || undefined, history: buildHistory(messages, results, cwd), files };
    return { results, orphans, env };
  }, [messages, cwd, files]);
  const sources = useMemo(() => sourcesByMessage(messages, results, settled), [messages, results, settled]);

  const start = Math.max(0, messages.length - shown);
  const lastAssistant = messages.findLastIndex(m => m.role === "assistant");
  const rows: ReactNode[] = [];
  for (let i = start; i < messages.length; i++) {
    const m = messages[i] as Msg;
    if (m.role === "toolResult") {
      if (!orphans.has(m)) continue;
      rows.push(<ToolCallView key={i} name={m.toolName} args={undefined} status={m.isError ? "error" : "done"} timed={false} result={m.content} />);
      continue;
    }
    rows.push(<Row key={i} msg={m} index={i} lastAssistant={i === lastAssistant} actions={actions} results={results} tools={tools} settled={settled} sources={sources.get(i)} />);
  }
  return (
    <ToolEnvContext value={env}>
      <div className="flex min-w-0 flex-col gap-4">
        {start > 0 ? (
          <button type="button" className="ghost cursor-target self-center px-3 py-1.5 font-mono text-xs" onClick={() => setShown(n => n + PAGE)}>
            show {Math.min(PAGE, start)} earlier ({start} hidden)
          </button>
        ) : null}
        {rows}
        {streaming ? (
          <div className="flex min-w-0 flex-col gap-2">
            <BlocksView content={streaming.content} tools={tools} results={results} settled={false} />
          </div>
        ) : null}
      </div>
    </ToolEnvContext>
  );
}
