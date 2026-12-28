import { useLayoutEffect, useRef, useState } from "react";
import { BookOpen, CalendarDays, Cpu, Mic, PanelsTopLeft, Plug, Plus, Radio, Settings, Terminal } from "lucide-react";
import { siGithub } from "simple-icons";
import LineSidebar from "../components/reactbits/LineSidebar/LineSidebar";
import StatusMark, { type StatusMarkStatus } from "../components/reactbits/StatusMark/StatusMark";
import { LibraryTree } from "../library/LibraryTree";
import { useLiveSessions, useTerminalSessions } from "../lib/live";
import { go, useView } from "../lib/nav";
import type { LiveInfo } from "../lib/protocol";
import { usePalette } from "./colors";

const MARK: Record<LiveInfo["status"], StatusMarkStatus> = {
  starting: "running",
  running: "running",
  idle: "pending",
  exited: "cancelled",
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** LineSidebar takes plain strings, so status marks are overlaid at each measured row. Rows are also made keyboard-operable. */
function LiveList({ live, activeKey }: { live: LiveInfo[]; activeKey: string | null }) {
  const pal = usePalette();
  const wrap = useRef<HTMLDivElement>(null);
  const [mid, setMid] = useState<number[]>([]);
  const titles = live.map((s) => clip(`${s.ephemeral ? "◌ " : ""}${s.title || base(s.cwd)}`, 26)); // ◌ = temporary (--no-session)
  const sig = `${activeKey}|${live.map((s) => s.key).join(",")}|${titles.join("|")}`;

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const rows = [...el.querySelectorAll("li")];
    rows.forEach((li, i) => {
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-label", live[i]?.title || "session");
      li.classList.add("cursor-target");
    });
    const measure = () => setMid(rows.map((li) => li.offsetTop + li.offsetHeight / 2));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const open = (i: number) => {
    const s = live[i];
    if (s) go({ kind: "live", key: s.key });
  };
  const idx = live.findIndex((s) => s.key === activeKey);

  return (
    <div
      ref={wrap}
      className="relative pl-6"
      onKeyDown={(e) => {
        const li = (e.target as HTMLElement).closest("li");
        if (!li || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        li.click();
      }}
    >
      <LineSidebar
        key={sig}
        items={titles}
        defaultActive={idx >= 0 ? idx : null}
        onItemClick={open}
        showIndex={false}
        markerLength={14}
        itemGap={12}
        fontSize={0.85}
        maxShift={8}
        proximityRadius={70}
        accentColor={pal.soft}
        textColor={pal.dim}
        markerColor={pal.line}
        className="[&_ul]:py-1"
      />
      {mid.length === live.length &&
        live.map((s, i) => (
          <span key={s.key} className="pointer-events-none absolute left-0 -translate-y-1/2" style={{ top: mid[i] }}>
            <StatusMark
              status={MARK[s.status]}
              size={16}
              strokeWidth={2.4}
              color={s.status === "idle" || s.status === "exited" ? pal.sideLive.idle : pal.sideLive.active}
              {...pal.mark}
            />
          </span>
        ))}
    </div>
  );
}

function GithubMark({ size = 14 }: { size?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="currentColor">
      <path d={siGithub.path} />
    </svg>
  );
}

/** Rows keep the original 13.6px / 20.4px type with 2px of padding (24px tall, 4px apart); the -mx-2 / px-2 pair lets the hover fill reach past the text without moving it. */
const ROW =
  "group cursor-target -mx-2 flex h-6 w-[calc(100%+1rem)] min-w-0 items-center gap-2 px-2 text-left text-[13.6px] leading-[20.4px] text-fg/90 transition-colors duration-150 hover:bg-[var(--surface-ghost-track)] hover:text-heading focus-visible:outline-2 focus-visible:outline-accent aria-[current=page]:bg-[var(--surface-ghost)] aria-[current=page]:font-medium aria-[current=page]:text-heading pointer-coarse:h-11 pointer-coarse:text-sm";
const ICON = "grid size-3.5 shrink-0 place-items-center text-muted group-aria-[current=page]:text-accent";

const TOOLS = [
  { kind: "meetings", label: "Meetings", icon: <Mic size={14} strokeWidth={1.8} aria-hidden="true" /> },
  { kind: "calendar", label: "Calendar", icon: <CalendarDays size={14} strokeWidth={1.8} aria-hidden="true" /> },
  { kind: "github", label: "GitHub", icon: <GithubMark /> },
  { kind: "local", label: "Local Models", icon: <Cpu size={14} strokeWidth={1.8} aria-hidden="true" /> },
  { kind: "tabs", label: "Browser Tabs", icon: <PanelsTopLeft size={14} strokeWidth={1.8} aria-hidden="true" /> },
  { kind: "mcp", label: "MCP", icon: <Plug size={14} strokeWidth={1.8} aria-hidden="true" /> },
  { kind: "skills", label: "Skills", icon: <BookOpen size={14} strokeWidth={1.8} aria-hidden="true" /> },
  { kind: "settings", label: "Settings", icon: <Settings size={14} strokeWidth={1.8} aria-hidden="true" /> },
] as const;

export function Sidebar() {
  const view = useView();
  const live = useLiveSessions();
  const terminal = useTerminalSessions();
  const activeKey = view.kind === "live" ? view.key : null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto min-[968px]:overflow-visible">
      {/* Header band: same 56 px height and hairline as the side panel's "Files" row, so one line runs across the app. Desktop
          padding is 32 px, the top bar's, so every icon in the sidebar lines up under the wordmark. */}
      <div className="flex h-14 shrink-0 border-b border-[var(--shell-border)]">
        <button
          type="button"
          onClick={() => go({ kind: "home" })}
          aria-current={view.kind === "home" ? "page" : undefined}
          className="group cursor-target flex h-full w-full items-center gap-2 px-3.5 text-left text-[13px] font-medium text-muted outline-offset-[-2px] transition-colors duration-150 hover:bg-[var(--surface-ghost-track)] hover:text-fg focus-visible:outline-2 focus-visible:outline-accent-hover aria-[current=page]:text-fg min-[968px]:px-8"
        >
          <span className="grid size-3.5 shrink-0 place-items-center group-aria-[current=page]:text-accent">
            <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
          </span>
          New session
        </button>
      </div>

      <nav aria-label="Tools" className="flex shrink-0 flex-col gap-1 px-3.5 pt-3 pb-4 min-[968px]:px-8">
        {TOOLS.map(({ kind, label, icon }) => (
          <button
            key={kind}
            type="button"
            aria-current={view.kind === kind ? "page" : undefined}
            onClick={() => go({ kind })}
            className={`${ROW} ${kind === "calendar" ? "max-[967px]:hidden" : ""}`}
          >
            <span className={ICON}>{icon}</span>
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>

      {/* pt-3: the .sidebar-scroll mask fades its top 12px; the Live heading must start below it, not under it. Below 968px the whole drawer scrolls instead, so this block grows to its content: overflow-x-clip (unlike hidden) does not make it a scroll container. */}
      <div className="sidebar-scroll shrink-0 overflow-x-clip px-3.5 pt-3 pb-9 min-[968px]:min-h-0 min-[968px]:flex-1 min-[968px]:shrink min-[968px]:overflow-y-auto min-[968px]:px-8">
        <h2 className="eyebrow m-0 mb-2 flex items-center gap-2">
          <Radio size={14} aria-hidden="true" className={live.some((s) => s.status === "running") ? "text-ok" : undefined} />
          <span className="flex-1">Live</span>
          <span className="font-mono font-normal text-faint">{live.length + terminal.length}</span>
        </h2>
        {live.length ? <LiveList live={live} activeKey={activeKey} /> : terminal.length ? null : <p className="t-meta m-0">No running sessions.</p>}
        {terminal.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => go({ kind: "file", path: t.path, cwd: t.cwd })}
            aria-current={view.kind === "file" && view.path === t.path ? "page" : undefined}
            className={`${ROW} mt-2`}
          >
            <span className={ICON}>
              <Terminal size={14} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 truncate">{t.title || base(t.cwd)}</span>
            <span className="badge shrink-0">terminal</span>
          </button>
        ))}

        <div className="-mx-3.5 mt-5 border-t border-[var(--shell-border)] px-3.5 pt-4 min-[968px]:-mx-8 min-[968px]:px-8">
          <LibraryTree />
        </div>
      </div>
    </div>
  );
}
