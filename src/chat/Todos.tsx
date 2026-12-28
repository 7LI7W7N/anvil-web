import { useState } from "react";
import SpringCheck from "../components/reactbits/SpringCheck/SpringCheck";
import StatusMark, { type StatusMarkStatus } from "../components/reactbits/StatusMark/StatusMark";
import type { TodoItem, TodoPhase } from "../lib/live";
import { usePalette } from "../shell/colors";

function phaseStatus(tasks: readonly TodoItem[]): StatusMarkStatus {
  if (tasks.length && tasks.every(t => t.status === "completed")) return "done";
  if (tasks.length && tasks.every(t => t.status === "abandoned")) return "cancelled";
  if (tasks.some(t => t.status === "in_progress" || t.status === "completed")) return "running";
  return "pending";
}

const INK: Record<TodoItem["status"], string> = {
  pending: "var(--color-fg)",
  in_progress: "var(--color-accent-soft)",
  completed: "var(--color-muted)",
  abandoned: "var(--color-muted)",
  blocked: "var(--color-warn)",
};

/** Read-only view of `get_state.todoPhases`: checked = completed. A 40 px glass bar floating over the transcript's top
 *  edge (see Pane `top`); collapsed it lets messages show through, open it turns near-opaque so the list reads cleanly. */
export function TodoPanel({ phases }: { phases: readonly TodoPhase[] }) {
  const pal = usePalette();
  const [open, setOpen] = useState(false);
  const all = phases.flatMap(p => p.tasks);
  if (!all.length) return null;
  const done = all.filter(t => t.status === "completed").length;
  return (
    <section
      aria-label="Tasks"
      className={`absolute inset-x-0 top-0 z-10 border-b border-[var(--shell-border)] backdrop-blur-xl backdrop-saturate-150 transition-colors duration-200 ${open ? "bg-surface/95" : "bg-bg/45"}`}
    >
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="cursor-target mx-auto flex h-10 w-full max-w-3xl items-center gap-2 px-3 text-left sm:px-4 pointer-coarse:h-11">
        <span className="eyebrow">Tasks</span>
        <span className="t-meta">
          {done}/{all.length}
          <span className="sr-only"> done</span>
        </span>
        <span className="h-1 flex-1 overflow-hidden bg-raised" aria-hidden="true">
          <span className="block h-full bg-accent transition-[width] duration-300" style={{ width: `${(done / all.length) * 100}%` }} />
        </span>
        <span className="t-meta" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>
      {open ? (
        <div className="mx-auto max-h-56 w-full max-w-3xl space-y-3 overflow-y-auto px-3 pb-3 sm:px-4">
          {phases.map((p, i) => (
            <div key={i}>
              <div className="t-row mb-1 flex items-center gap-2">
                <StatusMark status={phaseStatus(p.tasks)} size={16} strokeWidth={2} color="var(--color-muted)" doneColor="var(--color-ok)" errorColor="var(--color-err)" />
                <span className="min-w-0 truncate">{p.name || `Phase ${i + 1}`}</span>
              </div>
              <ul className="space-y-0.5 pl-6">
                {p.tasks.map((t, j) => (
                  <li key={j} className="min-w-0" title={t.notes}>
                    {/* inert: display only, the agent owns todo state */}
                    <div inert>
                      <SpringCheck
                        label={<span className={`break-words ${t.status === "abandoned" ? "line-through" : ""}`}>{t.content}{t.status === "blocked" ? " (blocked)" : ""}</span>}
                        checked={t.status === "completed"}
                        color={INK[t.status]}
                        fillColor="var(--color-accent)"
                        checkColor={pal.checkInk}
                        boxSize={16}
                        boxRadius={0}
                        fontSize={13}
                        className="min-h-7!"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
