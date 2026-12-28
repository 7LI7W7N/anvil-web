// Side-panel tabs backed by omp RPC: subagents, goal, side questions (btw).
import { ChevronRight, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import LatticeLoader from "../components/reactbits/LatticeLoader/LatticeLoader";
import StatusMark, { type StatusMarkStatus } from "../components/reactbits/StatusMark/StatusMark";
import { askBtw, btwLatest, cancelBtw, goalOp, markBtwRead, sendCmd, type BtwRecord, type BtwTurn, type Goal, type SessionState, type Subagent, type SubagentStatus, type ToolRun } from "../lib/live";
import { errText, isRec } from "../lib/util";
import { normalize, type Msg } from "./model";
import { Prose, Transcript } from "./Transcript";

const NO_TOOLS: Record<string, ToolRun> = {};
const btn = "cursor-target inline-flex h-9 items-center justify-center px-3 text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover disabled:opacity-50";
const Empty = ({ children }: { children: ReactNode }) => <p className="t-meta px-4 py-10 text-center leading-relaxed">{children}</p>;
const ErrLine = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="font-mono text-xs break-words text-err">
    {children}
  </p>
);

function elapsed(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

// ───────────────────────────── subagents ─────────────────────────────

const MARK: Record<SubagentStatus, StatusMarkStatus> = { pending: "pending", running: "running", completed: "done", failed: "failed", aborted: "cancelled" };

/** Messages of one subagent, rendered with the main Transcript. Polls while the subagent runs. */
function SubagentMessages({ sessionKey, id, running }: { sessionKey: string; id: string; running: boolean }) {
  const [state, setState] = useState<{ messages: Msg[] } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      sendCmd(sessionKey, { type: "get_subagent_messages", subagentId: id }).then(
        d => live && setState({ messages: (isRec(d) && Array.isArray(d.messages) ? d.messages : []).flatMap(m => normalize(m) ?? []) }),
        e => live && setState({ error: errText(e) }),
      );
    void load();
    const t = running ? window.setInterval(() => void load(), 3000) : undefined;
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [sessionKey, id, running]);
  if (!state) return <p className="t-meta px-3 pb-3">Loading messages…</p>;
  if ("error" in state) return <div className="px-3 pb-3"><ErrLine>{state.error}</ErrLine></div>;
  if (!state.messages.length) return <p className="t-meta px-3 pb-3">No messages yet.</p>;
  return (
    <div className="max-h-[28rem] overflow-y-auto border-t border-line bg-bg/40 px-3 py-3 text-[13px]">
      <Transcript messages={state.messages} tools={NO_TOOLS} settled={!running} />
    </div>
  );
}

function SubagentRow({ sessionKey, a }: { sessionKey: string; a: Subagent }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const running = a.status === "running" || a.status === "pending";
  const took = a.durationMs ?? (a.endedAt != null ? a.endedAt - a.startedAt : undefined);
  const meta = [a.toolCount != null ? `${a.toolCount} ${a.toolCount === 1 ? "tool" : "tools"}` : "", a.tokens != null ? `${a.tokens.toLocaleString()} tok` : "", a.cost ? `$${a.cost.toFixed(4)}` : "", took != null ? elapsed(took) : ""].filter(Boolean).join(" · ");
  return (
    <li className="border-b border-line">
      <div className="flex items-start">
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="cursor-target flex min-w-0 flex-1 items-start gap-2 px-3 py-2.5 text-left outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-accent-hover">
          <span className="mt-0.5 shrink-0">
            <StatusMark status={MARK[a.status]} size={16} strokeWidth={2} color="var(--color-accent-soft)" doneColor="var(--color-ok)" errorColor="var(--color-err)" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="truncate font-mono text-xs text-accent-soft">{a.agent}</span>
              <span className="sr-only">{a.status}</span>
            </span>
            <span className="t-row line-clamp-2 block break-words">{a.description || a.task || a.id}</span>
            {running ? (
              <span className="mt-1 block text-xs text-accent-soft">
                <LatticeLoader label={(a.activity || "Working").slice(0, 40)} status="working" pattern="orbit" fontSize={12} color="var(--color-accent-soft)" />
              </span>
            ) : a.lastOutput ? (
              <span className="t-meta mt-0.5 block truncate">{a.lastOutput}</span>
            ) : null}
            {meta ? <span className="t-meta mt-0.5 block">{meta}</span> : null}
          </span>
          <ChevronRight size={14} aria-hidden="true" className={`mt-1 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
        {running ? (
          <button type="button" aria-label={`Cancel subagent ${a.agent}`} title="Cancel subagent" onClick={() => sendCmd(sessionKey, { type: "cancel_subagent", subagentId: a.id }).catch(e => setErr(errText(e)))} className="ghost cursor-target m-2 grid h-7 w-7 shrink-0 place-items-center hover:text-err">
            <X size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {err ? <div className="px-3 pb-2"><ErrLine>{err}</ErrLine></div> : null}
      {open ? <SubagentMessages sessionKey={sessionKey} id={a.id} running={running} /> : null}
    </li>
  );
}

export function SubagentsTab({ sessionKey, s }: { sessionKey: string; s: SessionState }) {
  const list = Object.values(s.subagents).sort((x, y) => x.index - y.index);
  if (!list.length) return <Empty>No subagents yet. They show up here when the agent spawns task agents.</Empty>;
  return (
    <ul aria-label="Subagents">
      {list.map(a => (
        <SubagentRow key={a.id} sessionKey={sessionKey} a={a} />
      ))}
    </ul>
  );
}

// ───────────────────────────── goal ─────────────────────────────

const GOAL_TONE: Record<Goal["status"], string> = { active: "text-ok", paused: "text-warn", "budget-limited": "text-warn", complete: "text-accent-soft", dropped: "text-muted" };

export function GoalTab({ sessionKey, s }: { sessionKey: string; s: SessionState }) {
  const [objective, setObjective] = useState("");
  const [budget, setBudget] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const goal = s.goal && s.goal.status !== "dropped" ? s.goal : null;

  const run = async (op: Parameters<typeof goalOp>[1], args?: Parameters<typeof goalOp>[2]) => {
    setBusy(true);
    setErr("");
    try {
      await goalOp(sessionKey, op, args);
      if (op === "create") {
        setObjective("");
        setBudget("");
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  // Surface "Goal mode is disabled (goal.enabled)." up front instead of after a failed create.
  useEffect(() => {
    goalOp(sessionKey, "get").catch(e => setErr(errText(e)));
  }, [sessionKey]);

  const create = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(budget);
    if (objective.trim()) void run("create", { objective: objective.trim(), ...(budget.trim() && Number.isFinite(n) && n > 0 ? { token_budget: Math.floor(n) } : {}) });
  };
  const disabled = /disabled|goal\.enabled/i.test(err);
  return (
    <div className="flex flex-col gap-4 p-4">
      {goal ? (
        <section aria-label="Current goal" className="flex flex-col gap-3 border border-line bg-surface p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="eyebrow">Goal</span>
            <span className={`font-mono text-xs ${GOAL_TONE[goal.status]}`}>{goal.status}</span>
          </div>
          <p className="t-body break-words whitespace-pre-wrap">{goal.objective}</p>
          <div className="t-meta">
            <div className="flex justify-between gap-2">
              <span>
                {goal.tokensUsed.toLocaleString()} tokens{goal.tokenBudget != null ? ` of ${goal.tokenBudget.toLocaleString()}` : ""}
              </span>
              <span>{elapsed(goal.timeUsedSeconds * 1000)}</span>
            </div>
            {goal.tokenBudget ? (
              <div className="mt-1 h-1 overflow-hidden bg-raised" role="progressbar" aria-label="Token budget used" aria-valuemin={0} aria-valuemax={goal.tokenBudget} aria-valuenow={Math.min(goal.tokensUsed, goal.tokenBudget)}>
                <div className={`h-full ${goal.tokensUsed >= goal.tokenBudget ? "bg-warn" : "bg-accent"}`} style={{ width: `${Math.min(100, (goal.tokensUsed / goal.tokenBudget) * 100)}%` }} />
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {goal.status === "active" ? (
              <button type="button" disabled={busy} className={`${btn} ghost`} onClick={() => void run("pause")}>
                Pause
              </button>
            ) : null}
            {goal.status === "paused" || goal.status === "budget-limited" ? (
              <button type="button" disabled={busy} className={`${btn} cta`} onClick={() => void run("resume")}>
                Resume
              </button>
            ) : null}
            <button type="button" disabled={busy} className={`${btn} ghost hover:text-err`} onClick={() => void run("drop")}>
              {goal.status === "complete" ? "Clear" : "Drop"}
            </button>
          </div>
        </section>
      ) : (
        <form onSubmit={create} className="flex flex-col gap-2">
          <label className="eyebrow" htmlFor="goal-objective">
            New goal
          </label>
          <textarea id="goal-objective" rows={3} value={objective} onChange={e => setObjective(e.target.value)} placeholder="What should the agent achieve?" className="field w-full resize-y border border-line bg-bg p-2 text-[16px] sm:text-sm" />
          <label className="t-meta flex items-center gap-2">
            Token budget
            <input inputMode="numeric" value={budget} onChange={e => setBudget(e.target.value.replace(/\D/g, ""))} placeholder="optional" className="field min-w-0 flex-1 border border-line bg-bg px-2 text-[16px] text-fg sm:text-sm" />
          </label>
          <button type="submit" disabled={busy || !objective.trim()} className={`${btn} cta self-start`}>
            Create goal
          </button>
        </form>
      )}
      {err ? (
        <div className="flex flex-col gap-1">
          <ErrLine>{err}</ErrLine>
          {disabled ? (
            <p className="t-meta">
              Enable goals with <code className="text-fg">omp config set goal.enabled true</code>, then reopen this chat.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────────── side questions ─────────────────────────────

function BtwTurnView({ t, live }: { t: BtwTurn; live?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="self-end border border-accent/30 bg-accent/15 t-body px-2.5 py-1.5 break-words whitespace-pre-wrap">{t.question}</p>
      {t.answer ? <Prose text={t.answer} /> : null}
      {t.status === "running" ? <div className="text-xs text-accent-soft">{live}</div> : null}
      {t.status === "error" ? <ErrLine>{t.error || "Side question failed"}</ErrLine> : null}
      {t.status === "cancelled" || t.status === "interrupted" ? <p className="font-mono text-[11px] text-warn">{t.status}</p> : null}
    </div>
  );
}

function BtwItem({ sessionKey, r }: { sessionKey: string; r: BtwRecord }) {
  const latest = btwLatest(r);
  return (
    <li className="flex flex-col gap-3 border-b border-line px-4 py-3">
      {[r, ...r.followUps].map((t, i, all) => (
        <BtwTurnView
          key={i}
          t={t}
          live={
            i === all.length - 1 ? (
              <span className="flex items-center justify-between gap-2">
                <LatticeLoader label="Answering" status="working" pattern="orbit" fontSize={12} color="var(--color-accent-soft)" />
                <button type="button" onClick={() => void cancelBtw(sessionKey, r.id).catch(() => {})} className="ghost cursor-target px-2 py-1 text-err">
                  Cancel
                </button>
              </span>
            ) : null
          }
        />
      ))}
      <span className="sr-only">{latest.status}</span>
    </li>
  );
}

export function SideTab({ sessionKey, s }: { sessionKey: string; s: SessionState }) {
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    if (s.btwUnread) markBtwRead(sessionKey);
  }, [sessionKey, s.btwUnread]);
  const ask = (e: FormEvent) => {
    e.preventDefault();
    const question = q.trim();
    if (!question) return;
    setQ("");
    setErr("");
    askBtw(sessionKey, question).catch(e => setErr(errText(e)));
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form onSubmit={ask} className="flex shrink-0 gap-2 border-b border-line p-3">
        <input aria-label="Side question" value={q} onChange={e => setQ(e.target.value)} placeholder="Ask on the side…" className="field min-w-0 flex-1 border border-line bg-bg px-2.5 text-[16px] sm:text-sm" />
        <button type="submit" disabled={!q.trim()} className={`${btn} cta`}>
          Ask
        </button>
      </form>
      {err ? <div className="px-3 pt-2"><ErrLine>{err}</ErrLine></div> : null}
      {s.btw.length ? (
        <ul aria-label="Side questions" className="min-h-0 flex-1 overflow-y-auto">
          {[...s.btw].reverse().map(r => (
            <BtwItem key={r.id} sessionKey={sessionKey} r={r} />
          ))}
        </ul>
      ) : (
        <Empty>Side questions get answered without touching the main transcript or its context.</Empty>
      )}
    </div>
  );
}
