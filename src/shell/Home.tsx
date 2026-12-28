import { useEffect, useRef, useState } from "react";
import { Terminal } from "lucide-react";
import GlideSelect from "../components/reactbits/GlideSelect/GlideSelect";
import { GhostInput } from "../components/reactbits/GhostComplete/GhostComplete";
import { LiveScope } from "./LiveScope";
import StatusMark from "../components/reactbits/StatusMark/StatusMark";
import { NewSessionComposer } from "../chat/NewSession";
import { GitHubStrip } from "../github/GitHubStrip";
import { PlannerWidget } from "../coding/PlannerWidget";
import { FocusPane } from "../focus/FocusPane";
import { api } from "../lib/api";
import { useLiveSessions, useTerminalSessions } from "../lib/live";
import { go } from "../lib/nav";
import type { Project } from "../lib/protocol";
import { Backdrop } from "./Backdrop";
import { Wordmark } from "./Wordmark";
import { useMedia, usePrefs } from "./prefs";
import { usePalette } from "./colors";
import { UsagePanel } from "./UsagePanel";
import { ActivityBand, ActivityKpis } from "./ActivityPanel";

const ABSOLUTE = /^([a-zA-Z]:[\\/]|\/|\\\\)/;

export function ProjectPicker({ cwd, onPick }: { cwd: string; onPick: (cwd: string) => void }) {
  const pal = usePalette();
  const [projects, setProjects] = useState<Project[]>([]);
  const [err, setErr] = useState("");
  const [text, setText] = useState(cwd);
  useEffect(() => setText(cwd), [cwd]);
  useEffect(() => {
    api
      .projects()
      .then((p) => {
        const sorted = [...p].sort((a, b) => b.modified - a.modified);
        setProjects(sorted);
        if (!cwd && sorted[0]) onPick(sorted[0].cwd);
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = () => {
    const v = text.trim();
    if (v && v !== cwd) onPick(v);
  };

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="gs-scroll shrink-0">
        <GlideSelect
          ariaLabel="Project"
          size="lg"
          placeholder="Project…"
          menuWidth={288}
          options={projects.map((p) => ({ value: p.cwd, label: p.name, tag: String(p.sessionCount) }))}
          value={cwd}
          onChange={onPick}
          {...pal.glide}
          textColor="#ffffff"
          radius={0}
          className="cursor-target max-w-full pointer-coarse:[&>button]:min-h-11"
        />
      </div>
      <label className="sr-only" htmlFor="cwd-input">
        Project directory
      </label>
      <GhostInput
        id="cwd-input"
        wrapperClassName="min-w-0 sm:flex-1"
        className="field cursor-target w-full min-w-0 font-mono text-[13px] pointer-coarse:min-h-11"
        value={text}
        suggestions={projects.map((p) => p.cwd)}
        onAccept={setText}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        placeholder="Absolute path, e.g. D:\projects\app"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
      {err ? (
        <p role="alert" className="t-meta text-err sm:basis-full">
          {err}
        </p>
      ) : null}
    </div>
  );
}

const WORKING = new Set(["running", "starting"]);

/** Scroll the New session card into view and focus its first field: the composer when a project is set, else the path input. */
function focusNewSession(card: HTMLElement | null) {
  if (!card) return;
  card.scrollIntoView({ block: "start" });
  card.querySelector<HTMLElement>("textarea:not([disabled]), #cwd-input")?.focus({ preventScroll: true });
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.round(s / 60)}m`;
}

function LivePanel({ anim, small }: { anim: boolean; small: boolean }) {
  const pal = usePalette();
  const live = useLiveSessions();
  const terminal = useTerminalSessions();
  const working = live.filter((s) => WORKING.has(s.status)).length;
  const total = live.length + terminal.length;
  return (
    // Same shell as the New session card: p-4/p-5, eyebrow header, gap-4. Radar and list sit in matching framed panes.
    <section aria-label="Live sessions" className="glass flex min-w-0 flex-col gap-4 p-4 sm:p-5">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <span className="eyebrow">Live agents</span>
          <span className="t-meta font-mono">
            <span className="text-fg">{total}</span> open · <span className={working ? "text-accent-soft" : "text-fg"}>{working}</span> working
          </span>
        </div>
        <span className="badge" data-tone={working ? "accent" : undefined}>
          {working ? "working" : "idle"}
        </span>
      </header>

      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[18rem_minmax(0,1fr)]">
        {anim ? <LiveScope live={live} small={small} /> : null}

        {/* h-0 + min-h-full: the scope card sets the row height and the list scrolls inside it. */}
        <ul className={`m-0 flex min-w-0 list-none flex-col border border-line bg-bg/40 p-0 max-sm:max-h-72 max-sm:overflow-y-auto sm:overflow-y-auto ${anim ? "sm:h-0 sm:min-h-full" : "sm:col-span-2 sm:max-h-60"}`}>
          {total === 0 ? (
            <li className="t-body flex h-full min-h-24 items-center justify-center px-4 py-6 text-center text-muted">No live sessions. Start one above.</li>
          ) : null}
          {live.map((s) => (
            <li key={s.key} className="border-b border-line last:border-b-0">
              <button
                type="button"
                onClick={() => go({ kind: "live", key: s.key })}
                className="cursor-target flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-200 hover:bg-[var(--surface-ghost-track)]"
              >
                <StatusMark
                  status={WORKING.has(s.status) ? "running" : s.status === "exited" ? "cancelled" : "pending"}
                  size={18}
                  color={s.status === "idle" || s.status === "exited" ? pal.live.idle : pal.live.active}
                  {...pal.mark}
                />
                <span className="min-w-0 flex-1">
                  <span className="t-row block truncate">{s.title || "Untitled"}</span>
                  <span className="t-meta block truncate font-mono">{s.cwd}</span>
                </span>
              </button>
            </li>
          ))}
          {terminal.map((t) => (
            <li key={t.id} className="border-b border-line last:border-b-0">
              <button
                type="button"
                onClick={() => go({ kind: "file", path: t.path, cwd: t.cwd })}
                className="cursor-target flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-200 hover:bg-[var(--surface-ghost-track)]"
              >
                <Terminal size={18} aria-hidden="true" className="shrink-0 text-accent-soft" />
                <span className="min-w-0 flex-1">
                  <span className="t-row block truncate">{t.title || "Untitled"}</span>
                  <span className="t-meta block truncate font-mono">{t.cwd}</span>
                </span>
                <span className="badge shrink-0">terminal</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Home() {
  const { anim } = usePrefs();
  const small = useMedia("(max-width: 767px)");
  const [cwd, setCwd] = useState("");
  const [temp, setTemp] = useState(false);
  const card = useRef<HTMLElement>(null);
  const live = useLiveSessions();
  const terminal = useTerminalSessions();
  const [stamp, setStamp] = useState(Date.now());
  const [now, setNow] = useState(stamp);

  useEffect(() => setStamp(Date.now()), [live, terminal]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const onNew = () => focusNewSession(card.current);
    window.addEventListener("anvil:new-session", onNew);
    return () => window.removeEventListener("anvil:new-session", onNew);
  }, []);

  const working = live.filter((s) => WORKING.has(s.status)).length;
  const total = live.length + terminal.length;

  return (
    <div className="relative h-full overflow-hidden">
      <Backdrop />

      <div data-smooth className="relative h-full overflow-y-auto pt-safe pr-safe pb-safe">
        {/* Up to 2559 px one column of 1080 px. From 3000 px two columns of about the same width, so a 4K screen is not one narrow strip. */}
        <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-4 px-4 pt-6 pb-10 min-[968px]:gap-5 min-[968px]:px-8 min-[3000px]:grid min-[3000px]:max-w-[2200px] min-[3000px]:grid-cols-2 min-[3000px]:items-start">
          <div className="flex min-w-0 flex-col gap-4 min-[968px]:gap-5 min-[3000px]:col-span-2">
            <div className="h-32 w-full max-w-xl self-center sm:h-44 md:h-52 min-[3000px]:h-60 min-[3000px]:max-w-2xl short:h-28" aria-hidden="true">
              <Wordmark hero />
            </div>
            <header className="relative mb-1 flex items-start justify-between gap-4 min-[968px]:mb-2">
              <div className="flex min-w-0 flex-col gap-2">
                <h1 className="t-title m-0">Overview</h1>
                <p className="t-meta m-0 flex w-fit items-center gap-2 bg-bg/80 px-2 py-1 font-mono leading-4 text-muted" role="status">
                  <span aria-hidden="true" className={`pix-s pix-cell ${working ? "bg-accent" : "bg-ok"}`} />
                  <span className="min-w-0">
                    {total} live · {working} working<span className="max-sm:hidden"> · updated {ago(now - stamp)} ago</span>
                  </span>
                </p>
              </div>
              <button type="button" className="cta cursor-target flex h-9 shrink-0 items-center px-3.5 pointer-coarse:h-11" onClick={() => focusNewSession(card.current)}>
                New session
              </button>
            </header>

            <ActivityKpis />
          </div>

          <div className="flex min-w-0 flex-col gap-4 min-[968px]:gap-5">
            <section ref={card} className="glass flex min-w-0 scroll-mt-4 flex-col gap-4 p-4 sm:p-5" aria-label="New session">
              <div className="eyebrow">New session</div>
              <ProjectPicker cwd={cwd} onPick={setCwd} />
              <label className="t-meta flex min-h-8 w-fit cursor-pointer items-center gap-2 pointer-coarse:min-h-11">
                <input type="checkbox" className="cursor-target accent-accent" checked={temp} onChange={(e) => setTemp(e.target.checked)} />
                Temporary — not saved
              </label>
              {ABSOLUTE.test(cwd) ? (
                <NewSessionComposer cwd={cwd} ephemeral={temp} />
              ) : (
                <p className="t-body border border-dashed border-line px-4 py-6 text-center text-muted">Pick a project or type an absolute path to start.</p>
              )}
            </section>

            <PlannerWidget />

            <FocusPane />
          </div>

          <div className="flex min-w-0 flex-col gap-4 min-[968px]:gap-5">
            <LivePanel anim={anim} small={small} />
            <UsagePanel />

            <ActivityBand />
            <GitHubStrip />
          </div>
        </div>
      </div>
    </div>
  );
}
