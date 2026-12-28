import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Archive, BookOpen, CalendarDays, CornerDownLeft, Cpu, Folder, FolderOpen, GitBranch, Keyboard, Library, Mic, MousePointer2, Plug, Plus, Radio, Settings2, Sparkles, Tag, TextSearch, type LucideIcon } from "lucide-react";
import { api } from "../lib/api";
import { openSession, useLiveSessions } from "../lib/live";
import { go } from "../lib/nav";
import type { Project, SearchHit } from "../lib/protocol";
import { isHidden, liveKeyFor, projectName, useLibrary } from "../library/store";
import { setPrefs, usePrefs } from "./prefs";

type Item = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  /** `ctrl` = Ctrl/Cmd+Enter: show in the library instead of opening. */
  run: (ctrl: boolean) => void;
};
type Row = Item & { hits: number[] };

const MAX_ROWS = 50;

/** Subsequence match: matched char indices (score = lower is better), or null. Consecutive runs and early starts win. */
function fuzzy(q: string, text: string): { hits: number[]; score: number } | null {
  if (!q) return { hits: [], score: 0 };
  const t = text.toLowerCase();
  const sub = t.indexOf(q);
  if (sub >= 0) return { hits: Array.from({ length: q.length }, (_, i) => sub + i), score: sub };
  const hits: number[] = [];
  let at = 0;
  for (const c of q) {
    at = t.indexOf(c, at);
    if (at < 0) return null;
    hits.push(at++);
  }
  return { hits, score: 1000 + (hits.at(-1) ?? 0) - hits.length };
}

function Marked({ text, hits }: { text: string; hits: number[] }): ReactNode {
  if (!hits.length) return text;
  const on = new Set(hits);
  return [...text].map((c, i) =>
    on.has(i) ? (
      <b key={i} className="font-semibold text-accent-soft">
        {c}
      </b>
    ) : (
      c
    ),
  );
}

const scope = (folderId: string) => () => go({ kind: "library", folderId });

export function Palette({ onClose, onShortcuts }: { onClose: () => void; onShortcuts: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [projects, setProjects] = useState<Project[]>([]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const { lib } = useLibrary();
  const live = useLiveSessions();
  const prefs = usePrefs();
  const query = q.trim().toLowerCase();

  const prev = useRef(document.activeElement); // render-time: StrictMode re-runs effects after showModal moved focus
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    api.projects().then(setProjects, () => {});
    return () => (prev.current instanceof HTMLElement ? prev.current.focus() : undefined);
  }, []);

  useEffect(() => {
    if (query.length < 3) {
      setHits([]);
      return undefined;
    }
    let stale = false;
    const t = setTimeout(() => api.search(query).then(h => !stale && setHits(h), () => !stale && setHits([])), 150);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [query]);

  const rows = useMemo(() => {
    const items: Item[] = [
      { id: "a:home", group: "Actions", label: "New session", icon: Plus, run: () => go({ kind: "home" }) },
      ...[...projects]
        .sort((a, b) => b.modified - a.modified)
        .slice(0, 3)
        .map<Item>(p => ({
          id: `a:tmp:${p.cwd}`,
          group: "Actions",
          label: `New temporary chat in ${p.name}`,
          icon: Sparkles,
          run: () => void openSession({ cwd: p.cwd, ephemeral: true }).then(key => go({ kind: "live", key }), () => {}),
        })),
      { id: "a:lib", group: "Actions", label: "Open library", icon: Library, run: () => go({ kind: "library" }) },
      { id: "a:meet", group: "Actions", label: "Meetings", icon: Mic, run: () => go({ kind: "meetings" }) },
      { id: "a:cal", group: "Actions", label: "Calendar", icon: CalendarDays, run: () => go({ kind: "calendar" }) },
      { id: "a:gh", group: "Actions", label: "GitHub", icon: GitBranch, run: () => go({ kind: "github" }) },
      { id: "a:local", group: "Actions", label: "Local Models", icon: Cpu, run: () => go({ kind: "local" }) },
      { id: "a:mcp", group: "Actions", label: "MCP", icon: Plug, run: () => go({ kind: "mcp" }) },
      { id: "a:skills", group: "Actions", label: "Skills", icon: BookOpen, run: () => go({ kind: "skills" }) },
      { id: "a:arch", group: "Actions", label: "Archive view", icon: Archive, run: scope("archive") },
      { id: "a:set", group: "Actions", label: "Settings", icon: Settings2, run: () => go({ kind: "settings" }) },
      { id: "a:cur", group: "Actions", label: `Turn custom cursor ${prefs.cursor ? "off" : "on"}`, icon: MousePointer2, run: () => setPrefs({ cursor: !prefs.cursor }) },
      { id: "a:anim", group: "Actions", label: `Turn animated backgrounds ${prefs.anim ? "off" : "on"}`, icon: Radio, run: () => setPrefs({ anim: !prefs.anim }) },
      { id: "a:keys", group: "Actions", label: "Keyboard shortcuts", hint: "?", icon: Keyboard, run: onShortcuts },
      ...live.map<Item>(s => ({ id: `l:${s.key}`, group: "Live sessions", label: s.title || projectName(s.cwd), hint: s.ephemeral ? "temporary" : s.status, icon: Radio, run: () => go({ kind: "live", key: s.key }) })),
    ];
    const archived = lib?.archivedScopes ?? [];
    const sessions = (lib?.sessions ?? []).filter(s => !isHidden(s, archived));
    const open = (id: string, ctrl: boolean) => {
      const s = lib?.sessions.find(x => x.id === id);
      if (!s) return;
      const key = liveKeyFor(s, live);
      if (ctrl) go({ kind: "library", query: s.title });
      else go(key ? { kind: "live", key } : { kind: "file", path: s.path, cwd: s.cwd });
    };
    const sess = (s: (typeof sessions)[number]): Item => ({ id: `s:${s.id}`, group: "Sessions", label: s.title, hint: projectName(s.cwd), icon: FolderOpen, run: ctrl => open(s.id, ctrl) });
    const seen = new Set<string>();
    const sessionItems = (query ? sessions : sessions.slice(0, 8)).map(sess);
    const tags = [...new Set((lib?.sessions ?? []).flatMap(s => s.tags))].sort();
    const count = (pred: (s: (typeof sessions)[number]) => boolean) => `(${sessions.filter(pred).length})`;
    const rest: Item[] = [
      ...(lib?.folders ?? []).map<Item>(f => ({ id: `f:${f.id}`, group: "Folders", label: f.name, hint: count(s => s.folderId === f.id), icon: Folder, run: scope(f.id) })),
      ...projects.map<Item>(p => ({ id: `p:${p.cwd}`, group: "Projects", label: p.name, hint: count(s => s.cwd === p.cwd), icon: FolderOpen, run: scope(`project:${p.cwd}`) })),
      ...tags.map<Item>(t => ({ id: `t:${t}`, group: "Tags", label: t, hint: count(s => s.tags.includes(t)), icon: Tag, run: scope(`tag:${t}`) })),
    ];
    const all = [...items, ...sessionItems, ...rest];
    const scored = all.flatMap(it => {
      const m = fuzzy(query, it.label);
      return m ? [{ it, ...m }] : [];
    });
    const out: Row[] = [];
    for (const g of ["Actions", "Live sessions", "Sessions", "Folders", "Projects", "Tags"]) {
      const sorted = scored.filter(x => x.it.group === g).sort((a, b) => a.score - b.score);
      for (const x of sorted) (seen.add(x.it.id), out.push({ ...x.it, hits: x.hits }));
      if (g === "Sessions") {
        for (const h of hits) {
          const s = sessions.find(x => x.id === h.id);
          if (s && !seen.has(`s:${s.id}`)) (seen.add(`s:${s.id}`), out.push({ ...sess(s), hint: `${h.field}: ${h.snippet}`.slice(0, 80), icon: TextSearch, hits: [] }));
        }
      }
    }
    return out.slice(0, MAX_ROWS);
  }, [query, projects, hits, lib, live, prefs.cursor, prefs.anim, onShortcuts]);

  const cur = Math.min(active, Math.max(0, rows.length - 1));
  useEffect(() => {
    list.current?.querySelector(`[data-i="${cur}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cur, rows]);

  const run = (it: Row | undefined, ctrl: boolean) => {
    if (!it) return;
    onClose();
    it.run(ctrl);
  };

  return (
    <dialog
      ref={ref}
      aria-label="Command palette"
      onCancel={e => (e.preventDefault(), onClose())}
      onClick={e => e.target === ref.current && onClose()}
      className="glass m-auto mt-[12dvh] flex max-h-[min(34rem,76dvh)] w-[min(40rem,calc(100vw-1.5rem))] flex-col overflow-hidden border border-line bg-surface p-0 text-fg backdrop:bg-black/60 backdrop:backdrop-blur-sm max-sm:m-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:pt-safe max-sm:pb-safe max-sm:pr-safe"
    >
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={rows.length ? `palette-${cur}` : undefined}
        aria-label="Search commands, sessions, folders"
        placeholder="Search commands, sessions, folders…"
        value={q}
        onChange={e => (setQ(e.target.value), setActive(0))}
        onKeyDown={e => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive((cur + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % Math.max(1, rows.length));
          } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            run(rows[cur], e.ctrlKey || e.metaKey);
          }
        }}
        className="field h-12 w-full shrink-0 border-0 border-b border-line bg-transparent px-4 text-base outline-none"
      />
      <div ref={list} id="palette-list" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto py-1">
        {rows.length ? (
          rows.map((r, i) => (
            <div key={r.id}>
              {i === 0 || rows[i - 1]?.group !== r.group ? <p className="eyebrow px-4 pt-2 pb-1">{r.group}</p> : null}
              <div
                id={`palette-${i}`}
                data-i={i}
                role="option"
                aria-selected={i === cur}
                onMouseMove={() => setActive(i)}
                onClick={e => run(r, e.ctrlKey || e.metaKey)}
                title={r.hint ? `${r.label} · ${r.hint}` : r.label}
                className="cursor-target t-row flex min-h-11 items-center gap-3 px-4 py-1.5 aria-selected:bg-accent/15 aria-selected:text-heading"
              >
                <r.icon size={15} aria-hidden="true" className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate">
                  <Marked text={r.label} hits={r.hits} />
                </span>
                {r.hint ? <span className="t-meta max-w-[45%] shrink-0 truncate">{r.hint}</span> : null}
              </div>
            </div>
          ))
        ) : (
          <p className="t-body px-4 py-6 text-muted">No matches.</p>
        )}
      </div>
      <p className="t-meta flex shrink-0 items-center gap-3 border-t border-line px-4 py-2 max-sm:hidden">
        <span><kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> move</span>
        <span><kbd className="kbd"><CornerDownLeft size={10} aria-label="Enter" /></kbd> open</span>
        <span><kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">Enter</kbd> show in library</span>
        <span className="ml-auto"><kbd className="kbd">Esc</kbd> close</span>
      </p>
    </dialog>
  );
}
