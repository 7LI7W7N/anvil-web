import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, TerminalSquare } from "lucide-react";
import LatticeLoader from "../components/reactbits/LatticeLoader/LatticeLoader";
import StatusMark, { type StatusMarkStatus } from "../components/reactbits/StatusMark/StatusMark";
import { api } from "../lib/api";
import { attachSession, closeSession, editMessage, forkMessage, notify, openSession, regenerate, runBash, sendCmd, useConnected, useLiveSessions, useSession, useTerminalSessions, type SessionState, type ToolRun } from "../lib/live";
import { haptic } from "../lib/haptics";
import { go } from "../lib/nav";
import type { ApprovalMode, LiveInfo, Transcript as TranscriptDto } from "../lib/protocol";
import { liveKeyFor, useLibrary } from "../library/store";
import { ApprovalPicker, approvalHint, approvalLabel } from "./ApprovalPicker";
import { Composer, splitSelector, type SendOpts } from "./Composer";
import { ContextTools, ExportButton } from "./ContextTools";
import { DialogHost } from "./Dialogs";
import { normalize, type Msg } from "./model";
import { errText } from "../lib/util";
import { PromptNav } from "./PromptNav";
import { QueueChips } from "./Queue";
import { SessionContext } from "./SessionContext";
import { PanelToggle, SidePanel, usePanel, type PanelState } from "./SidePanel";
import { TodoPanel } from "./Todos";
import { summarizeArgs, ToolCallView, Transcript, type MsgActions } from "./Transcript";

const NO_TOOLS: Record<string, ToolRun> = {};

// ───────────────────────────── shared chrome ─────────────────────────────

function Header({ title, cwd, status, children }: { title: string; cwd: string; status: StatusMarkStatus; children?: ReactNode }) {
  return (
    <header className="flex min-h-14 shrink-0 items-center border-b border-[var(--shell-border)] bg-bg/60 px-3 py-1 sm:px-4">
      <div className="mx-auto flex w-full max-w-3xl items-center gap-x-2 sm:gap-x-4">
        <div className="flex min-w-0 flex-1 basis-0 items-center gap-2.5 sm:basis-48">
          <StatusMark status={status} size={18} strokeWidth={2} color="var(--color-accent-soft)" doneColor="var(--color-ok)" errorColor="var(--color-err)" />
          <div className="min-w-0">
            <h1 className="t-section truncate" title={title}>{title}</h1>
            <p className="t-meta truncate" title={cwd}>{cwd}</p>
          </div>
        </div>
        {children ? <div className="flex shrink-0 items-center gap-x-1 font-mono text-xs leading-4 text-muted sm:flex-wrap sm:gap-x-2 pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11">{children}</div> : null}
      </div>
    </header>
  );
}

/** Scroll container that follows the bottom while content grows, until the user scrolls up. `top` and `bottom` float
 *  over the transcript's edges (the glass Tasks bar, the glass take-over bar), so messages scroll beneath them. */
function Pane({ children, follow, empty, nav, top, bottom }: { children: ReactNode; follow: unknown; empty?: ReactNode; nav?: boolean; top?: ReactNode; bottom?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const toBottom = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  useLayoutEffect(() => {
    if (stick.current) toBottom();
  }, [follow]);
  useEffect(() => {
    const el = inner.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => {
      if (stick.current) toBottom();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        className="h-full overflow-x-hidden overflow-y-auto overscroll-contain"
        onScroll={e => {
          const el = e.currentTarget;
          const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          stick.current = near;
          setAway(a => (a === !near ? a : !near));
        }}
      >
        <div ref={inner} className={`mx-auto w-full max-w-3xl min-w-0 px-3 sm:px-4 ${top ? "pt-14" : "pt-4"} ${bottom ? "pb-[calc(4.5rem+env(safe-area-inset-bottom))]" : "pb-4"}`}>
          {empty ?? children}
        </div>
      </div>
      {top}
      {bottom}
      {away ? (
        <button
          type="button"
          aria-label="Jump to latest"
          onClick={() => {
            stick.current = true;
            toBottom();
            setAway(false);
          }}
          className={`cursor-target ghost absolute right-4 px-3 py-1.5 font-mono text-xs pointer-coarse:min-h-11 ${bottom ? "bottom-[calc(4.25rem+env(safe-area-inset-bottom))]" : "bottom-3"}`}
        >
          <ArrowDown size={12} aria-hidden="true" className="mr-1 inline" />latest
        </button>
      ) : null}
      {nav ? <PromptNav box={box} inner={inner} /> : null}
    </div>
  );
}

const STATUS: Record<LiveInfo["status"], StatusMarkStatus> = { starting: "pending", idle: "done", running: "running", exited: "cancelled" };

function money(c: number) {
  return `$${c < 1 ? c.toFixed(4) : c.toFixed(2)}`;
}

// ───────────────────────────── live session ─────────────────────────────

function currentTool(tools: Record<string, ToolRun>): ToolRun | undefined {
  let best: ToolRun | undefined;
  for (const t of Object.values(tools)) if (t.status === "running" && (!best || t.startedAt > best.startedAt)) best = t;
  return best;
}

function workingLabel(s: SessionState): string {
  const t = currentTool(s.tools);
  if (!t) return "Thinking";
  return t.intent || [t.name, summarizeArgs(t.args)].filter(Boolean).join(" ").slice(0, 48);
}

function LiveColumn({ sessionKey, panel }: { sessionKey: string; panel: PanelState }) {
  const s = useSession(sessionKey);
  const info = useLiveSessions().find(i => i.key === sessionKey);
  const connected = useConnected();
  useEffect(() => attachSession(sessionKey), [sessionKey]);

  const cwd = info?.cwd ?? "";
  const exited = s.exit != null || info?.status === "exited";
  const status: StatusMarkStatus = info ? STATUS[info.status] : s.isStreaming ? "running" : "pending";
  const failed = (cmd: Promise<unknown>) => cmd.catch(e => notify(sessionKey, "error", errText(e)));
  const [fill, setFill] = useState<{ text: string } | undefined>();
  const busy = s.isStreaming || s.compacting;
  const actions = useMemo<MsgActions>(
    () => ({
      busy,
      edit: i => void editMessage(sessionKey, i).then(text => setFill({ text }), e => notify(sessionKey, "error", errText(e))),
      fork: info?.ephemeral ? undefined : i => void forkMessage(sessionKey, i).catch(e => notify(sessionKey, "error", errText(e))),
      regenerate: i => void regenerate(sessionKey, i).catch(e => notify(sessionKey, "error", errText(e))),
    }),
    [sessionKey, busy, info?.ephemeral],
  );

  const send = async (text: string, o: SendOpts) => {
    haptic("tap");
    // `!cmd` runs a shell command through RPC `bash` instead of prompting the agent.
    if (text.startsWith("!") && text.slice(1).trim()) return void runBash(sessionKey, text.slice(1).trim());
    try {
      if (o.model) {
        const { model, thinking } = splitSelector(o.model);
        const i = model.indexOf("/");
        await sendCmd(sessionKey, { type: "set_model", provider: model.slice(0, i), modelId: model.slice(i + 1) });
        if (thinking) await sendCmd(sessionKey, { type: "set_thinking_level", level: thinking });
      }
      // While the agent runs omp needs a streamingBehavior: "steer" interrupts at the next tool boundary, "followUp" waits for the turn
      // to end (Alt+Enter). When idle omp ignores it, so a prompt racing an agent_start we have not seen yet is queued, not rejected.
      await sendCmd(sessionKey, { type: "prompt", message: text, ...(o.images.length ? { images: o.images } : {}), streamingBehavior: o.followUp ? "followUp" : "steer" });
    } catch (e) {
      haptic("error");
      notify(sessionKey, "error", errText(e));
    }
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <Header title={info?.title || s.sessionName || "Session"} cwd={cwd} status={status}>
        <span className="contents max-sm:hidden">{s.model ? <span title={`${s.model.provider}/${s.model.id}`}>{s.model.name}</span> : null}</span>
        <SessionContext messages={s.messages} tokens={s.contextTokens} window={s.contextWindow ?? s.model?.contextWindow} />
        {s.cost != null ? <span className="max-sm:hidden">{money(s.cost)}</span> : null}
        {info?.ephemeral ? <span className="badge px-1.5 text-[11px] max-[399px]:hidden" title="Started with --no-session: nothing is saved">temporary</span> : null}
        {s.approvalMode ? <span className="badge px-1.5 text-[11px] max-sm:hidden" title={`Approval mode: ${s.approvalMode}`}>{approvalLabel(s.approvalMode)}</span> : null}
        <button
          type="button"
          className="ghost cursor-target h-8 px-2 hover:text-err"
          onClick={() => {
            closeSession(sessionKey);
            go({ kind: "home" });
          }}
        >
          End
        </button>
        <ContextTools sessionKey={sessionKey} s={s} sessionId={info?.sessionId} ephemeral={info?.ephemeral} />
        <PanelToggle open={panel.open} onClick={() => panel.setOpen(!panel.open)} s={s} />
      </Header>
      {!connected ? (
        <p role="status" className="shrink-0 bg-warn/10 px-4 py-1 text-center font-mono text-xs text-warn">
          Reconnecting to server…
        </p>
      ) : null}
      <Pane
        nav
        follow={s}
        top={s.todoPhases.some(p => p.tasks.length) ? <TodoPanel phases={s.todoPhases} /> : undefined}
        empty={
          s.hydrated && s.messages.length === 0 && !s.streaming && !s.isStreaming ? (
            <p className="py-16 text-center font-mono text-sm text-muted">Send a message to start.</p>
          ) : undefined
        }
      >
        <Transcript messages={s.messages} tools={s.tools} streaming={s.streaming} settled={!s.isStreaming} actions={actions} cwd={cwd} />
        {s.isStreaming ? (
          <div className="mt-4 text-sm text-accent-soft">
            <LatticeLoader label={workingLabel(s)} status="working" pattern="orbit" fontSize={13} color="var(--color-accent-soft)" />
          </div>
        ) : null}
        {s.bash ? (
          <div className="mt-4">
            <ToolCallView name="bash" args={{ command: s.bash.command }} status="running" timed={false} />
          </div>
        ) : null}
        <DialogHost sessionKey={sessionKey} dialogs={s.dialogs} asking={Object.values(s.tools).some(t => t.name === "ask" && t.status === "running")} />
      </Pane>
      {exited ? (
        <div role="alert" className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] font-mono text-xs text-err sm:px-4">
          Session process exited{s.exit?.code != null ? ` (code ${s.exit.code})` : ""}.
          {s.exit?.stderr ? <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-muted">{s.exit.stderr}</pre> : null}
        </div>
      ) : (
        <Composer
          cwd={cwd}
          ready={s.hydrated && !!s.model}
          busy={s.isStreaming || s.bash != null}
          fill={fill}
          above={s.queue.steering.length + s.queue.followUp.length ? <QueueChips sessionKey={sessionKey} queue={s.queue} /> : undefined}
          placeholder="Message omp…  /commands  @files  !shell"
          currentModel={s.model}
          thinkingLevel={s.thinkingLevel}
          levels={s.levels}
          commands={s.commands}
          onSend={(t, o) => void send(t, o)}
          onStop={() => {
            haptic("warn");
            void failed(sendCmd(sessionKey, { type: s.bash ? "abort_bash" : "abort" }));
          }}
          onEffort={level => void failed(sendCmd(sessionKey, { type: "set_thinking_level", level }))}
        />
      )}
    </div>
  );
}

export function LiveSessionView({ sessionKey }: { sessionKey: string }) {
  const panel = usePanel();
  const cwd = useLiveSessions().find(i => i.key === sessionKey)?.cwd ?? "";
  return (
    <div className="flex h-full min-h-0">
      <LiveColumn sessionKey={sessionKey} panel={panel} />
      {panel.open ? <SidePanel sessionKey={sessionKey} cwd={cwd} tab={panel.tab} onTab={panel.setTab} onClose={() => panel.setOpen(false)} /> : null}
    </div>
  );
}

// ───────────────────────────── past session (file) ─────────────────────────────

type FileState = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ok"; t: TranscriptDto };

export function FileSessionView({ path, cwd }: { path: string; cwd: string }) {
  const [st, setSt] = useState<FileState>({ kind: "loading" });
  const [resuming, setResuming] = useState(false);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>();
  const [err, setErr] = useState("");
  const panel = usePanel();
  const want = path.replace(/\\/g, "/").toLowerCase();
  const term = useTerminalSessions().find(t => t.path.replace(/\\/g, "/").toLowerCase() === want);
  // An older file of a thread (an Edit/Regenerate/Fork/Handoff or a lease move left it behind): point at the newest one, never continue this one.
  const { lib } = useLibrary();
  const liveList = useLiveSessions();
  const mine = lib?.sessions.find(s => s.path.replace(/\\/g, "/").toLowerCase() === want);
  const latest = mine && !mine.tip ? lib?.sessions.find(s => s.tip && s.threadId === mine.threadId) : undefined;
  const openLatest = () => {
    if (!latest) return;
    const key = liveKeyFor(latest, liveList);
    go(key ? { kind: "live", key } : { kind: "file", path: latest.path, cwd: latest.cwd });
  };
  const modified = term?.modified; // a terminal omp wrote: reload the transcript (the view remounts per path, so state starts as "loading")
  useEffect(() => {
    let live = true;
    api.transcript(path).then(
      t => live && setSt({ kind: "ok", t }),
      e => live && setSt(p => (p.kind === "ok" ? p : { kind: "error", error: errText(e) })),
    );
    return () => {
      live = false;
    };
  }, [path, modified]);

  const messages = useMemo<Msg[]>(() => (st.kind === "ok" ? st.t.messages.flatMap(m => normalize(m) ?? []) : []), [st]);

  // A terminal that wrote in the last 15 s is mid-turn: closing it would cut the turn off (server enforces the same).
  const [now, setNow] = useState(Date.now);
  const busy = term ? now - term.modified < 15_000 : false;
  useEffect(() => {
    if (!busy || !term) return undefined;
    const t = window.setTimeout(() => setNow(Date.now()), term.modified + 15_000 - Date.now() + 50);
    return () => clearTimeout(t);
  }, [busy, term]);
  useEffect(() => setNow(Date.now()), [modified]);

  const resume = async (takeOver = false) => {
    if (takeOver && !window.confirm("Close omp in the terminal for this chat and continue it here? The terminal returns to its prompt. Anything the terminal is still running (e.g. a long command) will be stopped.")) return;
    setResuming(true);
    setErr("");
    try {
      if (takeOver) await api.takeOver(path);
      await openSession({ cwd, resume: path, approvalMode });
    } catch (e) {
      setErr(errText(e));
      setResuming(false);
    }
  };

  const sessionCwd = st.kind === "ok" ? st.t.cwd || cwd : cwd;
  return (
    <div className="flex h-full min-h-0">
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <Header title={st.kind === "ok" ? st.t.title || "Session" : "Session"} cwd={sessionCwd} status="done">
          <SessionContext messages={messages} />
          {term ? (
            <span className="inline-flex h-8 items-center gap-2 px-1 max-sm:hidden" title="Running in a terminal; the transcript updates live">
              <span aria-hidden="true" className="size-2 shrink-0 bg-ok" />
              Terminal · live
            </span>
          ) : (
            <span className="inline-flex h-8 items-center px-1 max-sm:hidden">Read-only</span>
          )}
          {st.kind === "ok" ? <ExportButton sessionId={st.t.id} /> : null}
          <PanelToggle open={panel.open} onClick={() => panel.setOpen(!panel.open)} />
        </Header>
        {latest ? (
          <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--shell-border)] bg-white/[0.04] px-3 py-2 sm:px-4">
            <p className="t-body mx-auto min-w-0 flex-1 basis-56 break-words sm:mx-0">A newer version of this chat exists.</p>
            <button type="button" onClick={openLatest} className="cta cursor-target inline-flex h-11 shrink-0 items-center justify-center px-5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover">
              Open latest
            </button>
          </div>
        ) : null}
        <Pane
          follow={st}
          nav
          bottom={
            latest ? null : (
              <div className="absolute inset-x-0 bottom-0 z-10 border-t border-[var(--shell-border)] bg-bg/45 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150">
                <div className="mx-auto flex h-14 w-full max-w-3xl items-center gap-3 px-3 sm:px-4 pointer-coarse:h-16">
                  <span className="eyebrow shrink-0 max-sm:hidden">Approval</span>
                  <div className="shrink-0">
                    <ApprovalPicker value={approvalMode} onChange={setApprovalMode} hint={false} />
                  </div>
                  {err ? (
                    <p role="alert" title={err} className="t-meta min-w-0 flex-1 truncate text-err">
                      {err}
                    </p>
                  ) : (
                    <p title={approvalHint(approvalMode)} className="t-meta min-w-0 flex-1 truncate max-md:hidden">
                      {approvalHint(approvalMode)}
                    </p>
                  )}
                  {term ? (
                    <button
                      type="button"
                      disabled={resuming || busy || st.kind !== "ok"}
                      onClick={() => void resume(true)}
                      title="Close the terminal's omp for this chat and continue here"
                      className="cta cursor-target ml-auto inline-flex h-8 shrink-0 items-center gap-2 px-3 text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover disabled:opacity-50 pointer-coarse:h-11"
                    >
                      <TerminalSquare size={14} aria-hidden="true" />
                      {resuming ? "Taking over…" : busy ? "Terminal is working…" : "Take over"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={resuming || st.kind !== "ok"}
                      onClick={() => void resume()}
                      className="cta cursor-target ml-auto inline-flex h-8 shrink-0 items-center px-3 text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover disabled:opacity-50 pointer-coarse:h-11"
                    >
                      {resuming ? "Starting…" : "Continue session"}
                    </button>
                  )}
                </div>
              </div>
            )
          }
        >
          {st.kind === "loading" ? <p className="py-16 text-center font-mono text-sm text-muted">Loading transcript…</p> : null}
          {st.kind === "error" ? (
            <p role="alert" className="py-16 text-center font-mono text-sm text-err">
              {st.error}
            </p>
          ) : null}
          {st.kind === "ok" ? <Transcript messages={messages} tools={NO_TOOLS} settled cwd={sessionCwd} /> : null}
        </Pane>
      </div>
      {panel.open ? <SidePanel cwd={sessionCwd} tab="files" onTab={panel.setTab} onClose={() => panel.setOpen(false)} /> : null}
    </div>
  );
}
