// Right-hand panel of a chat: Subagents, Goal, Side questions, Files. A 360px column on wide screens, a full-screen sheet below that.
import { PanelRight, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { useSession, type SessionState } from "../lib/live";
import { FilesPanel } from "../workspace";
import { GoalTab, SideTab, SubagentsTab } from "./AgentTabs";

export type PanelTab = "subagents" | "goal" | "side" | "files";
const LIVE_TABS: readonly [PanelTab, string][] = [["subagents", "Subagents"], ["goal", "Goal"], ["side", "Side"], ["files", "Files"]];
const FILE_TABS: readonly [PanelTab, string][] = [["files", "Files"]];
const KEY = "anvil.sidePanel";
/** Below this width the panel is a sheet (and never starts open). Keep in step with the `min-[1100px]` classes. */
const WIDE = "(min-width: 1100px)";

type Saved = { open: boolean; tab: PanelTab };
export type PanelState = Saved & { setOpen: (open: boolean) => void; setTab: (tab: PanelTab) => void };

function load(): Saved {
  let tab: PanelTab = "subagents";
  let open = false;
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (typeof v === "object" && v !== null) {
      const r = v as Record<string, unknown>;
      if (LIVE_TABS.some(([t]) => t === r.tab)) tab = r.tab as PanelTab;
      open = r.open === true && window.matchMedia(WIDE).matches;
    }
  } catch {
    // unreadable storage: defaults
  }
  return { open, tab };
}

/** Open/closed + active tab, remembered in localStorage. */
export function usePanel(): PanelState {
  const [p, setP] = useState(load);
  const set = (next: Partial<Saved>) =>
    setP(cur => {
      const v = { ...cur, ...next };
      try {
        localStorage.setItem(KEY, JSON.stringify(v));
      } catch {
        // storage full or blocked: still works for this page view
      }
      return v;
    });
  return { ...p, setOpen: (open: boolean) => set({ open }), setTab: (tab: PanelTab) => set({ tab }) };
}

const goalLive = (s: SessionState) => (s.goal?.status === "active" ? 1 : 0);
const runningSubs = (s: SessionState) => Object.values(s.subagents).filter(a => a.status === "running" || a.status === "pending").length;
const badges = (s: SessionState): Record<PanelTab, number> => ({ subagents: runningSubs(s), goal: goalLive(s), side: s.btwUnread, files: 0 });

/** Header button. `s` is absent for read-only past sessions. */
export function PanelToggle({ open, onClick, s }: { open: boolean; onClick: () => void; s?: SessionState }) {
  const n = s ? runningSubs(s) + goalLive(s) + s.btwUnread : 0;
  return (
    <button type="button" aria-label="Side panel" aria-pressed={open} title="Subagents, goal, side questions, files" onClick={onClick} className={`ghost cursor-target relative grid h-8 w-8 place-items-center hover:text-fg ${open ? "text-accent-soft" : ""}`}>
      <PanelRight size={14} strokeWidth={1.8} aria-hidden="true" />
      {n > 0 && !open ? (
        <span aria-hidden="true" className="absolute -top-1 -right-1 grid min-w-3.5 place-items-center bg-accent px-0.5 font-mono text-[9px] leading-3.5 text-on-accent">
          {n}
        </span>
      ) : null}
    </button>
  );
}

function Tabs({ tabs, tab, onTab, count }: { tabs: readonly [PanelTab, string][]; tab: PanelTab; onTab: (t: PanelTab) => void; count: Record<PanelTab, number> }) {
  const move = (e: KeyboardEvent) => {
    const i = tabs.findIndex(([t]) => t === tab);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : null;
    const next = to == null ? undefined : tabs[(to + tabs.length) % tabs.length];
    if (!next) return;
    e.preventDefault();
    onTab(next[0]);
    document.getElementById(`sp-tab-${next[0]}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Side panel" onKeyDown={move} className="flex min-w-0 flex-1 self-stretch overflow-x-auto">
      {tabs.map(([t, label]) => (
        <button
          key={t}
          id={`sp-tab-${t}`}
          type="button"
          role="tab"
          aria-selected={t === tab}
          aria-controls="sp-body"
          tabIndex={t === tab ? 0 : -1}
          onClick={() => onTab(t)}
          className={`cursor-target relative flex h-full items-center gap-1.5 px-3 text-[13px] font-medium outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-accent-hover ${t === tab ? "text-fg after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-accent" : "text-muted hover:text-fg"}`}
        >
          {label}
          {count[t] ? (
            <span className="bg-accent px-1 text-[10px] leading-4 text-on-accent">
              {count[t]}
              <span className="sr-only"> {t === "side" ? "unread" : "active"}</span>
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

const NO_BADGES: Record<PanelTab, number> = { subagents: 0, goal: 0, side: 0, files: 0 };

function Body({ sessionKey, cwd, tab }: { sessionKey: string; cwd: string; tab: PanelTab }) {
  const s = useSession(sessionKey);
  return (
    <>
      {tab === "subagents" ? <SubagentsTab sessionKey={sessionKey} s={s} /> : null}
      {tab === "goal" ? <GoalTab sessionKey={sessionKey} s={s} /> : null}
      {tab === "side" ? <SideTab sessionKey={sessionKey} s={s} /> : null}
      {tab === "files" ? <FilesPanel cwd={cwd} sessionKey={sessionKey} /> : null}
    </>
  );
}

function LiveTabs({ sessionKey, tab, onTab }: { sessionKey: string; tab: PanelTab; onTab: (t: PanelTab) => void }) {
  return <Tabs tabs={LIVE_TABS} tab={tab} onTab={onTab} count={badges(useSession(sessionKey))} />;
}

/** `sessionKey` absent = read-only past session: Files only. */
export function SidePanel({ sessionKey, cwd, tab, onTab, onClose }: { sessionKey?: string; cwd: string; tab: PanelTab; onTab: (t: PanelTab) => void; onClose: () => void }) {
  const active = sessionKey ? tab : "files";
  return (
    <aside
      aria-label="Side panel"
      onKeyDown={e => e.key === "Escape" && !window.matchMedia(WIDE).matches && onClose()}
      className="fixed inset-x-0 bottom-0 top-[calc(var(--header-h)+env(safe-area-inset-top))] z-[1300] flex flex-col bg-bg min-[1100px]:static min-[1100px]:inset-auto min-[1100px]:z-auto min-[1100px]:w-[360px] min-[3000px]:w-[440px] min-[1100px]:shrink-0 min-[1100px]:border-l min-[1100px]:border-[var(--shell-border)] min-[1100px]:bg-bg/60"
    >
      <div className="flex h-14 shrink-0 items-center border-b border-[var(--shell-border)]">
        {sessionKey ? <LiveTabs sessionKey={sessionKey} tab={active} onTab={onTab} /> : <Tabs tabs={FILE_TABS} tab="files" onTab={onTab} count={NO_BADGES} />}
        <button type="button" aria-label="Close side panel" onClick={onClose} className="ghost cursor-target mx-3 grid h-8 w-8 shrink-0 place-items-center hover:text-fg [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11">
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div id="sp-body" role="tabpanel" aria-labelledby={`sp-tab-${active}`} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
        {sessionKey ? <Body sessionKey={sessionKey} cwd={cwd} tab={active} /> : <FilesPanel cwd={cwd} />}
      </div>
    </aside>
  );
}
