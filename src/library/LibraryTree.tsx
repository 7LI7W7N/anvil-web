import { Archive, Check, Folder, FolderGit2, FolderPlus, Library, MessageSquare, Pin, Radio, Tag, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useMedia } from "../shell/prefs";
import BranchedMenu, { type BranchedMenuItem } from "../components/reactbits/BranchedMenu/BranchedMenu";
import { go, useView } from "../lib/nav";
import { useLiveSessions } from "../lib/live";
import { arrange } from "../lib/order";
import type { LibrarySession } from "../lib/protocol";
import { usePalette } from "../shell/colors";
import { openScopeMenu, openSessionMenu } from "./SessionMenu";
import { actions, drag, isHidden, liveKeyFor, projectName, useLibrary } from "./store";

const item =
  "cursor-target flex w-fit max-w-full items-center gap-2 truncate text-left text-[13.6px] leading-[20.4px] py-[2px] pointer-coarse:min-h-11 text-fg/90 transition-[color,transform] duration-200 ease-out focus-visible:outline-2 focus-visible:outline-accent [@media(hover:hover)_and_(pointer:fine)]:hover:translate-x-0.5 hover:text-accent-hover";

/** Sessions shown under each branch; the rest sit behind the branch's "All N" leaf. */
const PER_BRANCH = 8;
/** BranchedMenu leaves never wrap or truncate, so long titles are cut here to fit the 228px column. */
const MAX_LABEL = 24;
const SCOPE = "scope:";
const ICON = { size: 14, strokeWidth: 1.8 } as const;

function Link({ active, onClick, onDrop, children }: { active?: boolean; onClick: () => void; onDrop?: (sid: string) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      onDragOver={onDrop && (e => (e.preventDefault(), setOver(true)))}
      onDragLeave={onDrop && (() => setOver(false))}
      onDrop={
        onDrop &&
        (e => {
          e.preventDefault();
          setOver(false);
          if (drag.id) onDrop(drag.id);
        })
      }
      className={`${item} ${active ? "font-medium text-accent-soft hover:text-accent-soft" : ""} ${over ? "bg-white/10" : ""}`}
    >
      {children}
    </button>
  );
}

function NewFolder() {
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (name === null)
    return (
      <button type="button" aria-label="New folder" title="New folder" className="cursor-target grid size-7 place-items-center text-muted hover:bg-white/10 hover:text-fg pointer-coarse:size-11" onClick={() => setName("")}>
        <FolderPlus {...ICON} />
      </button>
    );
  const save = async () => {
    try {
      const f = await actions.createFolder(name);
      setName(null);
      go({ kind: "library", folderId: f.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <form
      className="flex w-full items-center gap-1"
      onSubmit={e => {
        e.preventDefault();
        void save();
      }}
    >
      <input
        autoFocus
        aria-label="Folder name"
        placeholder="Folder name"
        value={name}
        maxLength={80}
        onChange={e => (setName(e.target.value), setError(null))}
        onKeyDown={e => e.key === "Escape" && setName(null)}
        className="field h-7 min-w-0 flex-1 px-2 text-[13px]"
      />
      <button type="submit" aria-label="Create folder" disabled={!name.trim()} className="cursor-target grid size-7 place-items-center text-accent-soft disabled:opacity-40">
        <Check {...ICON} />
      </button>
      <button type="button" aria-label="Cancel" className="cursor-target grid size-7 place-items-center text-muted" onClick={() => setName(null)}>
        <X {...ICON} />
      </button>
      {error ? <span className="sr-only" role="alert">{error}</span> : null}
    </form>
  );
}

/** Drag position inside the menu: branch index, session leaf index (null = header or scope leaf), lower half, on the header. */
type Drop = { branch: number; leaf: number | null; after: boolean; head: boolean };

export function LibraryTree() {
  const pal = usePalette();
  const coarse = useMedia("(pointer: coarse)");
  const { lib, error } = useLibrary();
  const live = useLiveSessions();
  const view = useView();
  const menu = useRef<HTMLDivElement>(null);
  const idsRef = useRef<string[][]>([]);
  const folderOfRef = useRef<(string | null)[]>([]);
  const [dropAt, setDropAt] = useState<Drop | null>(null);

  // BranchedMenu rows are plain buttons. Session leaves drag (not the trailing "All N →" scope leaf); folder headers drag too.
  useEffect(() => {
    const sections = menu.current?.querySelectorAll(".group\\/section") ?? [];
    sections.forEach((section, i) => {
      const n = idsRef.current[i]?.length ?? 0;
      section.querySelectorAll<HTMLButtonElement>("button:not([aria-expanded])").forEach((b, k) => (b.draggable = k < n));
      const head = section.querySelector<HTMLButtonElement>(":scope > button");
      if (head) head.draggable = folderOfRef.current[i] != null;
    });
  });

  if (!lib) return <div className="text-[13.6px] text-muted">{error ? `Library: ${error}` : "Loading…"}</div>;

  // Library list is newest first (pinned on top). Pinned and folder branches follow the manual order set by dragging.
  // Archived sessions, folders and projects only appear under the Archive link.
  const scopesOff = lib.archivedScopes;
  const visible = lib.sessions.filter(s => !isHidden(s, scopesOff));
  const archivedCount = lib.sessions.filter(s => s.tip).length - visible.length;
  const pinned = arrange(
    visible.filter(s => s.pinned),
    lib.order.pinned,
  );
  const projects = new Map<string, LibrarySession[]>();
  for (const s of visible) projects.set(s.cwd, [...(projects.get(s.cwd) ?? []), s]);
  const tagCounts = new Map<string, number>();
  for (const s of visible) for (const t of s.tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const tags = [...tagCounts].sort(([a], [b]) => a.localeCompare(b));

  const leafIcon = (s: LibrarySession) => (liveKeyFor(s, live) ? <Radio {...ICON} className="text-ok" /> : <MessageSquare {...ICON} />);
  const branch = (label: string, scope: string, icon: ReactNode, sessions: LibrarySession[]): BranchedMenuItem => {
    const title = (s: LibrarySession) => {
      const t = s.title || "Untitled";
      return t.length > MAX_LABEL ? `${t.slice(0, MAX_LABEL - 1)}…` : t;
    };
    return {
      label: `${label} (${sessions.length})`,
      value: SCOPE + scope,
      icon,
      children: [
        ...sessions.slice(0, PER_BRANCH).map(s => ({ value: s.id, label: title(s), icon: leafIcon(s) })),
        { value: SCOPE + scope, label: sessions.length > PER_BRANCH ? `All ${sessions.length} →` : "Open →" },
      ],
    };
  };
  // Per branch index: what dropping there does, and the full ordered member ids for reordering inside it.
  // "All sessions" takes a session out of its folder; Directories take no drops (a directory is where omp ran).
  const targets: ({ kind: "all"; ids: string[] } | { kind: "pin"; ids: string[] } | { kind: "folder"; id: string; ids: string[] } | null)[] = [];
  const branchIds: string[][] = [];
  /** Folder id per branch, for the right-click menu on its header (null = All sessions, Pinned, Directories). */
  const branchScopes: (string | null)[] = [];
  /** Folder id per branch (null otherwise): which headers can be dragged to reorder folders. */
  const folderOf: (string | null)[] = [];
  /** Per branch: "project:<cwd>" for each leaf of the Directories branch, for its right-click menu. */
  const leafScopes: string[][] = [];
  const items: BranchedMenuItem[] = [];
  const add = (it: BranchedMenuItem, members: LibrarySession[], t: (typeof targets)[number], scope: string | null, dirs: string[] = []) => {
    items.push(it);
    branchIds.push(members.slice(0, PER_BRANCH).map(s => s.id));
    targets.push(t);
    branchScopes.push(scope);
    folderOf.push(t?.kind === "folder" ? t.id : null);
    leafScopes.push(dirs);
  };
  add(branch("All sessions", "", <Library {...ICON} />, visible), visible, { kind: "all", ids: [] }, null);
  if (pinned.length) add(branch("Pinned", "pinned", <Pin {...ICON} />, pinned), pinned, { kind: "pin", ids: pinned.map(s => s.id) }, null);
  for (const f of lib.folders) {
    if (scopesOff.includes(f.id)) continue;
    const members = arrange(
      visible.filter(s => s.folderId === f.id),
      lib.order[f.id],
    );
    add(branch(f.name, f.id, <Folder {...ICON} />, members), members, { kind: "folder", id: f.id, ids: members.map(s => s.id) }, f.id);
  }
  const dirs = [...projects].map(([cwd, list]) => ({ scope: `project:${cwd}`, label: `${projectName(cwd)} (${list.length})` }));
  if (dirs.length) {
    add(
      { label: `Directories (${dirs.length})`, value: `${SCOPE}dirs`, icon: <FolderGit2 {...ICON} />, children: dirs.map(d => ({ value: SCOPE + d.scope, label: d.label, icon: <FolderGit2 {...ICON} /> })) },
      [],
      null,
      null,
      dirs.map(d => d.scope),
    );
  }

  // The highlighted leaf follows the open session or library scope. A session listed under both "All sessions" and
  // its folder opens the folder's branch.
  // An older version highlights its thread's tip, the row the tree shows.
  const openFile = lib.sessions.find(s => (view.kind === "file" && view.path === s.path) || (view.kind === "live" && view.key === liveKeyFor(s, live)));
  const openSession = openFile && lib.sessions.find(s => s.tip && s.threadId === openFile.threadId);
  const active = openSession?.id ?? (view.kind === "library" ? SCOPE + (view.folderId ?? "") : "");
  const holds = (it: BranchedMenuItem) => it.children?.some(c => c.value === active);
  const specific = items.findIndex((it, i) => i > 0 && holds(it));
  const openIndex = specific >= 0 ? specific : holds(items[0] as BranchedMenuItem) ? 0 : -1;

  const select = (value: string) => {
    if (value.startsWith(SCOPE)) return go({ kind: "library", folderId: value.slice(SCOPE.length) || undefined });
    const s = lib.sessions.find(x => x.id === value);
    if (!s) return;
    const key = liveKeyFor(s, live);
    go(key ? { kind: "live", key } : { kind: "file", path: s.path, cwd: s.cwd });
  };

  idsRef.current = branchIds;
  folderOfRef.current = folderOf;

  // BranchedMenu has no drag API: locate branch and leaf from the DOM (sections and leaf buttons render in item order).
  const locate = (e: ReactMouseEvent): Drop | null => {
    const el = e.target as HTMLElement;
    const section = el.closest(".group\\/section");
    const i = section ? [...(menu.current?.querySelectorAll(".group\\/section") ?? [])].indexOf(section) : -1;
    if (i < 0 || !section) return null;
    const btn = el.closest("button");
    const leaves = [...section.querySelectorAll("button:not([aria-expanded])")];
    const k = btn ? leaves.indexOf(btn) : -1;
    const leaf = k >= 0 && k < Math.max(branchIds[i]?.length ?? 0, leafScopes[i]?.length ?? 0) ? k : null;
    const after = btn ? e.clientY > btn.getBoundingClientRect().top + btn.offsetHeight / 2 : false;
    return { branch: i, leaf, after, head: !!btn?.hasAttribute("aria-expanded") };
  };
  const onDragStart = (e: DragEvent) => {
    const at = locate(e);
    const folder = at?.head ? folderOf[at.branch] : null;
    const id = at && at.leaf !== null ? branchIds[at.branch]?.[at.leaf] : undefined;
    if (!folder && !id) return;
    drag.folder = folder ?? null;
    drag.id = folder ? null : (id ?? null);
    e.dataTransfer.setData("text/plain", folder ?? id ?? "");
    e.dataTransfer.effectAllowed = "move";
  };
  const onDragOver = (e: DragEvent) => {
    const at = drag.id || drag.folder ? locate(e) : null;
    // A folder only lands on another folder's header; a session on Pinned or any folder branch.
    const ok = at !== null && (drag.folder ? at.head && folderOf[at.branch] != null && folderOf[at.branch] !== drag.folder : targets[at.branch] != null);
    if (ok) e.preventDefault();
    const next = ok ? at : null;
    if (JSON.stringify(next) !== JSON.stringify(dropAt)) setDropAt(next);
  };
  const onDrop = (e: DragEvent) => {
    const at = locate(e);
    setDropAt(null);
    if (drag.folder) {
      const over = at?.head ? folderOf[at.branch] : null;
      if (over && over !== drag.folder) {
        e.preventDefault();
        void actions.moveFolder(drag.folder, over, at?.after ?? false);
      }
      return;
    }
    const t = at ? targets[at.branch] : null;
    const id = drag.id;
    if (!at || !t || !id) return;
    e.preventDefault();
    if (t.kind === "all") return void actions.move(id, null);
    if (!t.ids.includes(id)) return void (t.kind === "pin" ? actions.pin(id, true) : actions.move(id, t.id));
    const over = at.leaf === null ? undefined : branchIds[at.branch]?.[at.leaf];
    if (!over || over === id) return;
    const ids = t.ids.filter(x => x !== id);
    ids.splice(ids.indexOf(over) + (at.after ? 1 : 0), 0, id);
    void actions.reorder(t.kind === "pin" ? "pinned" : t.id, ids);
  };
  const line = (after: boolean) => `box-shadow: inset 0 ${after ? "-2px" : "2px"} 0 var(--color-accent-soft);`;
  const reordering = dropAt?.leaf != null && drag.id != null && targets[dropAt.branch]?.ids.includes(drag.id);
  const indicator =
    dropAt === null
      ? ""
      : drag.folder
        ? `.group\\/section:nth-of-type(${dropAt.branch + 1}) > button { ${line(dropAt.after)} }`
        : reordering
          ? `.group\\/section:nth-of-type(${dropAt.branch + 1}) button:not([aria-expanded]):nth-of-type(${(dropAt.leaf ?? 0) + 1}) { ${line(dropAt.after)} }`
          : `.group\\/section:nth-of-type(${dropAt.branch + 1}) > button { color: var(--color-accent-soft); background: color-mix(in srgb, var(--color-accent) 12%, transparent); }`;

  return (
    <nav aria-label="Session library" className="flex max-h-full min-h-0 w-full flex-col gap-2 overflow-y-auto pr-1 [scrollbar-width:none]">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">Library</span>
        <NewFolder />
      </div>
      <div
        ref={menu}
        onDragStart={onDragStart}
        onDragEnd={() => ((drag.id = null), (drag.folder = null), setDropAt(null))}
        onDragOver={onDragOver}
        onDragLeave={e => !menu.current?.contains(e.relatedTarget as Node | null) && setDropAt(null)}
        onDrop={onDrop}
        onContextMenu={e => {
          const at = locate(e);
          if (!at) return;
          const id = at.leaf !== null ? branchIds[at.branch]?.[at.leaf] : undefined;
          const dir = at.leaf !== null ? leafScopes[at.branch]?.[at.leaf] : undefined;
          const scope = at.head ? branchScopes[at.branch] : null;
          if (id) openSessionMenu(e, id);
          else if (dir) openScopeMenu(e, dir);
          else if (scope) openScopeMenu(e, scope, () => go({ kind: "library", folderId: scope, rename: true }));
        }}
        className="cursor-targets relative"
      >
        {indicator ? <style>{indicator}</style> : null}
        {/* Remount when the active leaf changes so BranchedMenu's uncontrolled highlight and open section follow navigation. */}
        <BranchedMenu
          key={active}
          items={items}
          defaultActive={active}
          defaultOpen={openIndex >= 0 ? openIndex : 0 /* All sessions */}
          onSelect={select}
          width={228}
          rowHeight={coarse ? 44 : 26}
          className="pointer-coarse:[&_button[aria-expanded]]:flex pointer-coarse:[&_button[aria-expanded]]:min-h-11 pointer-coarse:[&_button[aria-expanded]]:items-center"
          indent={30}
          trunk={8}
          radius={0}
          fontSize={13}
          color="#ffffff"
          accentColor={pal.soft}
          lineColor={pal.line}
        />
      </div>
      {tags.length ? (
        <div className="flex flex-col" aria-label="Tags">
          <p className="eyebrow px-0.5 pt-1">Tags</p>
          {tags.map(([t, n]) => (
            <Link key={t} active={view.kind === "library" && view.folderId === `tag:${t}`} onClick={() => go({ kind: "library", folderId: `tag:${t}` })}>
              <Tag {...ICON} aria-hidden="true" />
              {t} <span className="text-xs text-faint">({n})</span>
            </Link>
          ))}
        </div>
      ) : null}
      <Link active={view.kind === "library" && view.folderId === "archive"} onClick={() => go({ kind: "library", folderId: "archive" })} onDrop={id => void actions.archive(id, true)}>
        <Archive {...ICON} aria-hidden="true" />
        Archive <span className="text-xs text-faint">({archivedCount})</span>
      </Link>
      <p className="t-meta px-0.5 pointer-coarse:hidden">Right-click for more. Drag a folder's name to reorder folders; drag sessions to reorder them, or onto a branch or Archive to file them.</p>
    </nav>
  );
}
