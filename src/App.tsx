import { useEffect, useRef, useState, type ReactNode } from "react";
import { Activity, Command, Menu, Search, Settings2, X } from "lucide-react";
import TargetCursor from "./components/reactbits/TargetCursor/TargetCursor";
import { FileSessionView, LiveSessionView } from "./chat/views";
import { GitHubView } from "./github/GitHubView";
import { CalendarView } from "./calendar/CalendarView";
import { LocalModelsView } from "./local/LocalModelsView";
import { TabsView } from "./tabs/TabsView";
import { McpView } from "./mcp/McpView";
import { SkillsView } from "./skills/SkillsView";
import { LibraryView } from "./library/LibraryView";
import { SessionMenuHost } from "./library/SessionMenu";
import { MeetingIndicator } from "./meetings/MeetingIndicator";
import { MeetingsView } from "./meetings/MeetingsView";
import { openTarget, trackView, useLiveSessions, useTerminalSessions, type OpenTarget } from "./lib/live";
import { isRec } from "./lib/util";
import { go, useView, type View } from "./lib/nav";
import { Home } from "./shell/Home";
import { Palette } from "./shell/Palette";
import { Shortcuts } from "./shell/Shortcuts";
import { useMedia, usePrefs } from "./shell/prefs";
import { usePalette } from "./shell/colors";
import { Settings } from "./shell/Settings";
import { Sidebar } from "./shell/Sidebar";
import { TabBar } from "./shell/TabBar";
import { Wordmark } from "./shell/Wordmark";
import { Logomark } from "./shell/Logomark";
import { ToastHost } from "./shell/ToastHost";
import { useSmoothScroll } from "./shell/smooth";

/** Pages that grow past the viewport and do not scroll themselves. */
const Scroll = ({ children }: { children: ReactNode }) => (
  // The tab bar already covers the safe area when it shows.
  <div data-smooth className="h-full overflow-y-auto pt-safe pr-safe pb-[max(0px,calc(env(safe-area-inset-bottom)_-_var(--tabbar-h,0px)))]">{children}</div>
);

function Screen({ view }: { view: View }) {
  switch (view.kind) {
    case "home":
      return <Home />;
    case "live":
      return <LiveSessionView key={view.key} sessionKey={view.key} />;
    case "file":
      return <FileSessionView key={view.path} path={view.path} cwd={view.cwd} />;
    case "settings":
      return <Settings />;
    case "library":
      return (
        <Scroll>
          <LibraryView folderId={view.folderId} query={view.query} rename={view.rename} />
        </Scroll>
      );
    case "meetings":
      return (
        <Scroll>
          <MeetingsView id={view.id} />
        </Scroll>
      );
    case "github":
      return (
        <Scroll>
          <GitHubView />
        </Scroll>
      );
    case "local":
      return <LocalModelsView />;
    case "tabs":
      return <TabsView />;
    case "mcp":
      return <McpView />;
    case "skills":
      return <SkillsView />;
    case "calendar":
      return <CalendarView />;
  }
}

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function App() {
  const view = useView();
  const live = useLiveSessions();
  const terminal = useTerminalSessions();
  const { cursor, anim } = usePrefs();
  const pal = usePalette();
  // The sidebar rail needs 968px; below that it becomes the full-screen drawer (reactbits.dev hides it at <=967px).
  const desktop = useMedia("(min-width: 968px)");
  const finePointer = useMedia("(pointer: fine)");
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const [open, setOpen] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  useSmoothScroll(main, anim && !reduced);
  const drawerOpen = open && !desktop;
  const running = live.filter((s) => s.status === "running" || s.status === "starting").length;

  useEffect(() => setOpen(false), [view]);
  useEffect(() => trackView(view), [view]);
  useEffect(() => {
    // Offline-launch shell cache + Web Push; needs a secure context (localhost or the Tailscale https URL), otherwise `serviceWorker` is absent.
    if (!("serviceWorker" in navigator)) return undefined;
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    // Notification tapped while a tab was open: the service worker focuses it and posts the target.
    const onMsg = (e: MessageEvent) => {
      if (isRec(e.data) && e.data.type === "anvil-open" && isRec(e.data.open)) void openTarget(e.data.open as OpenTarget);
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, []);
  useEffect(() => {
    // Notification tapped with no tab open: the service worker opened `/#key=…&file=…&cwd=…`.
    if (!location.hash.includes("=")) return;
    const q = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, "", location.pathname);
    void openTarget({ key: q.get("key") ?? undefined, file: q.get("file") ?? undefined, cwd: q.get("cwd") ?? undefined, view: q.get("view") ?? undefined });
  }, []);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    drawer.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const showTabBar = !desktop && view.kind !== "live" && view.kind !== "file";
  useEffect(() => {
    document.documentElement.style.setProperty("--tabbar-h", showTabBar ? "calc(var(--tabbar-base) + env(safe-area-inset-bottom))" : "0px");
    return () => document.documentElement.style.setProperty("--tabbar-h", "0px");
  }, [showTabBar]);
  const [palette, setPalette] = useState(false);
  const [keys, setKeys] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault(); // also stops the composer textarea from seeing it
        e.stopPropagation();
        setKeys(false);
        setPalette((o) => !o);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target) || document.querySelector("dialog[open]")) return;
      if (e.key === "/") go({ kind: "library", query: "" });
      else if (e.key === "?") setKeys(true);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // HTML5 drag-and-drop stops pointermove, which freezes the custom cursor mid-screen. Drop it for the drag.
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const on = () => setDragging(true);
    const off = () => setDragging(false);
    document.addEventListener("dragstart", on);
    document.addEventListener("dragend", off);
    document.addEventListener("drop", off);
    return () => {
      document.removeEventListener("dragstart", on);
      document.removeEventListener("dragend", off);
      document.removeEventListener("drop", off);
    };
  }, []);

  const viewKey = view.kind === "live" ? view.key : view.kind === "file" ? view.path : view.kind;

  return (
    <div className="h-dvh w-full overflow-hidden bg-bg text-fg">
      {cursor && finePointer && !reduced && !dragging ? (
        // `.cursor-targets button`: components we cannot tag per element (BranchedMenu) opt in their buttons.
        <TargetCursor targetSelector=".cursor-target, .cursor-targets button" cursorColor={pal.soft} blendMode="normal" />
      ) : null}
      <SessionMenuHost />
      <ToastHost />
      {palette ? <Palette onClose={() => setPalette(false)} onShortcuts={() => setKeys(true)} /> : null}
      {keys ? <Shortcuts onClose={() => setKeys(false)} /> : null}

      <header className="pt-safe fixed inset-x-0 top-0 z-[1500] box-content flex h-(--header-h) items-center gap-2 border-b border-[var(--shell-border)] bg-bg/85 px-4 backdrop-blur-xl backdrop-saturate-150 min-[968px]:gap-3 min-[968px]:px-8">
        {desktop ? null : (
          <button
            type="button"
            aria-label={drawerOpen ? "Close menu" : "Open menu"}
            aria-expanded={drawerOpen}
            onClick={() => setOpen((o) => !o)}
            className="ghost cursor-target grid size-9 shrink-0 place-items-center bg-[var(--surface-ghost)] pointer-coarse:size-11"
          >
            {drawerOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
        )}
        {/* Below 968px the logo sits centred in the header, between the menu button and the actions. */}
        <button
          type="button"
          aria-label="Anvil home"
          onClick={() => go({ kind: "home" })}
          className="cursor-target flex h-7 min-w-0 shrink-0 items-center gap-2.5 overflow-hidden pointer-coarse:h-11 max-[967px]:absolute max-[967px]:left-1/2 max-[967px]:-translate-x-1/2"
        >
          <Logomark height={14} className="shrink-0 text-heading" />
          <span className="block h-7 w-[104px] shrink-0">
            <Wordmark />
          </span>
        </button>

        <div className="ml-auto flex items-center gap-2 min-[968px]:gap-3">
          <button
            type="button"
            aria-label="Search sessions"
            onClick={() => go({ kind: "library", query: "" })}
            className="ghost cursor-target flex h-9 items-center gap-2 pr-[9px] pl-3.5 pointer-coarse:h-11 max-md:size-9 max-md:justify-center max-md:p-0 max-md:pointer-coarse:size-11 max-[480px]:hidden"
          >
            <Search size={15} aria-hidden="true" />
            <span className="max-md:hidden">Search…</span>
            <kbd className="kbd max-md:hidden">/</kbd>
          </button>
          <button
            type="button"
            aria-label="Command palette"
            aria-keyshortcuts="Control+K Meta+K"
            onClick={() => setPalette(true)}
            className="ghost cursor-target flex h-9 items-center gap-2 pr-[9px] pl-3 pointer-coarse:h-11 max-md:size-9 max-md:justify-center max-md:p-0 max-md:pointer-coarse:size-11 max-[400px]:hidden"
          >
            <Command size={15} aria-hidden="true" />
            <kbd className="kbd max-md:hidden">Ctrl K</kbd>
          </button>
          <MeetingIndicator />
          <button
            type="button"
            aria-label={`${live.length + terminal.length} live sessions, ${running} working`}
            onClick={() => go({ kind: "home" })}
            className="ghost cursor-target flex h-9 min-w-11 items-center justify-center gap-2 px-3 pointer-coarse:h-11 max-md:px-2.5"
          >
            <Activity size={15} aria-hidden="true" className={running ? "text-accent-soft" : undefined} />
            <span className="tabular-nums">{live.length + terminal.length}</span>
            <span className="max-md:hidden">live</span>
          </button>
          <button
            type="button"
            aria-label="Settings"
            aria-current={view.kind === "settings" ? "page" : undefined}
            onClick={() => go({ kind: "settings" })}
            className="ghost cursor-target grid size-9 place-items-center pointer-coarse:size-11 max-[967px]:hidden aria-[current=page]:bg-[var(--surface-ghost-hover)] aria-[current=page]:text-heading"
          >
            <Settings2 size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <aside
        ref={drawer}
        tabIndex={-1}
        aria-label="Sessions"
        inert={!desktop && !drawerOpen}
        className={`fixed z-[1400] overflow-hidden bg-bg outline-none transition-transform duration-[280ms] ease-[var(--ease-drawer)] max-[967px]:inset-x-0 max-[967px]:top-[calc(var(--header-h)+env(safe-area-inset-top))] max-[967px]:bottom-[var(--tabbar-h,0px)] min-[968px]:top-(--header-h) min-[968px]:bottom-0 min-[968px]:left-0 min-[968px]:w-[calc(var(--sidebar-w)+2rem)] min-[968px]:border-r min-[968px]:border-[var(--shell-border)] min-[968px]:bg-bg/80 min-[968px]:backdrop-blur-[18px] ${drawerOpen || desktop ? "translate-x-0" : "-translate-x-full"}`}
      >
        <Sidebar />
      </aside>

      <main ref={main} className="fixed inset-x-0 top-(--header-h) bottom-[var(--tabbar-h,0px)] min-w-0 bg-[radial-gradient(48rem_32rem_at_100%_0%,var(--glow),transparent_70%)] min-[968px]:pl-[calc(var(--sidebar-w)+2rem)]">
        <div key={viewKey} className="view-in relative h-full min-h-0">
          <Screen view={view} />
        </div>
      </main>
      {showTabBar ? <TabBar drawerOpen={drawerOpen} /> : null}
    </div>
  );
}
