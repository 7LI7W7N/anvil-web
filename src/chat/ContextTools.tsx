// Header menu: compact now, auto-compact toggle, handoff. Kept in a menu so the phone header stays short.
import { Download, Flame, Layers, Minimize2, SquareArrowOutUpRight, Turtle, Zap } from "lucide-react";
import { useState } from "react";
import { compactNow, handoff, notify, setAutoCompaction, setCacheWarming, setFastMode, setSlowMode, type CacheWarming, type SessionState } from "../lib/live";
import { downloadSession } from "../library/Panels";
import { ICON } from "./MessageActions";
import { Menu, type MenuEntry } from "./Menu";

const WARMING: readonly [CacheWarming, string][] = [["off", "Cache warming: off"], ["streaming", "Cache warming: while running"], ["idle", "Cache warming: also idle"]];

export function ContextTools({ sessionKey, s, sessionId, ephemeral }: { sessionKey: string; s: SessionState; sessionId?: string; ephemeral?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const busy = s.isStreaming || s.compacting;
  const fail = (p: Promise<unknown>) => void p.catch((e: unknown) => notify(sessionKey, "error", e instanceof Error ? e.message : String(e)));
  const wait = busy ? "Wait for the agent to finish" : undefined;
  const items: MenuEntry[] = [
    { key: "compact", label: "Compact now", icon: <Minimize2 {...ICON} />, disabled: busy, title: wait, run: () => fail(compactNow(sessionKey)) },
    { key: "auto", label: "Auto-compact", icon: <Layers {...ICON} />, checked: s.autoCompaction === true, run: () => fail(setAutoCompaction(sessionKey, s.autoCompaction !== true)) },
    {
      key: "handoff",
      label: "Handoff to new session",
      icon: <SquareArrowOutUpRight {...ICON} />,
      disabled: busy,
      title: wait,
      run: () => window.confirm("Summarize this chat into a new session and continue there? The current session file stays as it is.") && fail(handoff(sessionKey)),
    },
    { key: "fast", label: "Fast mode", icon: <Zap {...ICON} />, checked: s.fastMode === true, run: () => fail(setFastMode(sessionKey, s.fastMode !== true)) },
    {
      key: "slow",
      label: "Slow mode",
      icon: <Turtle {...ICON} />,
      checked: s.slowMode === true,
      disabled: s.slowSupported === false,
      title: s.slowSupported === false ? "Not available for the current model" : "Cheaper, lower-priority service tier",
      run: () => fail(setSlowMode(sessionKey, s.slowMode !== true)),
    },
    ...WARMING.map(([mode, label]): MenuEntry => ({ key: `warm-${mode}`, label, icon: <Flame {...ICON} />, checked: (s.cacheWarming ?? "idle") === mode, title: "Prompt-cache warming for this session", run: () => fail(setCacheWarming(sessionKey, mode)) })),
    ...(sessionId && !ephemeral ? exportEntries(sessionId) : []),
  ];
  return (
    <>
      <button
        type="button"
        aria-label="Context tools"
        aria-haspopup="menu"
        aria-expanded={at != null}
        title={s.compacting ? "Working on context…" : "Context tools"}
        className="ghost cursor-target grid h-8 w-8 place-items-center hover:text-fg"
        onClick={e => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right - 240, y: r.bottom + 4 });
        }}
      >
        <Layers size={14} strokeWidth={1.8} aria-hidden="true" className={s.compacting ? "animate-pulse text-accent-soft" : ""} />
      </button>
      {at ? <Menu x={at.x} y={at.y} label="Context" items={items} onClose={() => setAt(null)} /> : null}
    </>
  );
}

const FORMATS = [["html", "HTML"], ["md", "Markdown"], ["json", "JSON"]] as const;
const exportEntries = (id: string): MenuEntry[] => FORMATS.map(([f, label]) => ({ key: `export-${f}`, label: `Export ${label}`, icon: <Download {...ICON} />, run: () => downloadSession(id, f) }));

/** Read-only file view header: export menu. */
export function ExportButton({ sessionId }: { sessionId: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        aria-label="Export session"
        aria-haspopup="menu"
        aria-expanded={at != null}
        title="Export"
        className="ghost cursor-target grid h-8 w-8 place-items-center hover:text-fg"
        onClick={e => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right - 240, y: r.bottom + 4 });
        }}
      >
        <Download size={14} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {at ? <Menu x={at.x} y={at.y} label="Export" items={exportEntries(sessionId)} onClose={() => setAt(null)} /> : null}
    </>
  );
}
