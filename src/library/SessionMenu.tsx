// Right-click menu for a session, folder or project; shared by the Library and the sidebar tree. One host, mounted once in App.
import { Archive, ArchiveRestore, ArrowUpRight, Check, Download, Folder, FolderMinus, History, Pencil, Pin, PinOff, SlidersHorizontal, Tag, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useLiveSessions } from "../lib/live";
import { go } from "../lib/nav";
import { downloadSession, openPanel, PanelHost } from "./Panels";
import { actions, age, liveKeyFor, projectName, useLibrary } from "./store";

/** `id`: a session id, or for `scope` a folder id / "project:<cwd>". */
type Open = { kind: "session" | "scope"; id: string; x: number; y: number; onRename?: () => void };
let current: Open | null = null;
const subs = new Set<() => void>();
const set = (next: Open | null) => {
  current = next;
  for (const f of subs) f();
};

/** Opening from the Menu key / Shift+F10 has no pointer position: anchor under the element instead. */
function place(e: ReactMouseEvent, kind: Open["kind"], id: string, onRename?: () => void) {
  e.preventDefault();
  e.stopPropagation();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const keyboard = e.clientX === 0 && e.clientY === 0;
  set({ kind, id, x: keyboard ? r.left + 16 : e.clientX, y: keyboard ? r.bottom : e.clientY, onRename });
}

/** Call from an onContextMenu (or a "…" button) handler. */
export const openSessionMenu = (e: ReactMouseEvent, id: string, onRename?: () => void) => place(e, "session", id, onRename);
/** `scope`: a folder id or "project:<cwd>". */
export const openScopeMenu = (e: ReactMouseEvent, scope: string, onRename?: () => void) => place(e, "scope", scope, onRename);

const ICON = { size: 14, strokeWidth: 1.8, "aria-hidden": true } as const;
const fail = (p: Promise<unknown>) => void p.catch((e: unknown) => window.alert(e instanceof Error ? e.message : String(e)));

function Item({ icon, children, onSelect, checked, danger }: { icon: ReactNode; children: ReactNode; onSelect: () => void; checked?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      onClick={() => {
        set(null);
        onSelect();
      }}
      className={`cursor-target flex h-8 w-full items-center gap-2.5 px-2.5 text-left text-[13px] outline-none pointer-coarse:h-11 hover:bg-white/[0.08] focus-visible:bg-white/[0.08] ${danger ? "text-err" : "text-fg/90 hover:text-white focus-visible:text-white"}`}
    >
      <span className={`grid w-4 place-items-center ${danger ? "" : "text-muted"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate" title={typeof children === "string" ? children : undefined}>{children}</span>
      {checked ? <Check {...ICON} className="text-accent-soft" /> : null}
    </button>
  );
}

const Separator = () => <div role="separator" className="my-1 border-t border-line" />;
const Caption = ({ children }: { children: ReactNode }) => <p className="t-meta truncate px-2.5 pt-1 pb-1.5">{children}</p>;

function MenuHost() {
  const open = useSyncExternalStore(
    cb => (subs.add(cb), () => subs.delete(cb)),
    () => current,
  );
  const { lib } = useLibrary();
  const live = useLiveSessions();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e: Event) => {
      if ((e.type === "pointerdown" || e.type === "scroll") && box.current?.contains(e.target as Node)) return;
      set(null);
    };
    const onKey = (e: KeyboardEvent) => {
      const items = [...(box.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === "Escape") set(null);
      else if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
      else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Keep the menu inside the viewport, then focus its first item.
  useLayoutEffect(() => {
    const el = box.current;
    if (!open || !el) return;
    el.style.left = `${Math.max(8, Math.min(open.x, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(open.y, innerHeight - el.offsetHeight - 8))}px`;
    el.querySelector<HTMLElement>("button")?.focus();
  }, [open]);

  if (!open || !lib) return null;

  let label: string;
  let items: ReactNode;
  if (open.kind === "session") {
    const s = lib.sessions.find(x => x.id === open.id);
    if (!s) return null;
    const key = liveKeyFor(s, live);
    const versions = lib.sessions.filter(x => x.threadId === s.threadId).sort((a, b) => b.created - a.created); // created, not modified: omp rewrites every file on a rename
    label = s.title;
    items = (
      <>
        <Item icon={<ArrowUpRight {...ICON} />} onSelect={() => go(key ? { kind: "live", key } : { kind: "file", path: s.path, cwd: s.cwd })}>
          {key ? "Go to live session" : "Open"}
        </Item>
        <Item icon={s.pinned ? <PinOff {...ICON} /> : <Pin {...ICON} />} onSelect={() => fail(actions.pin(s.id, !s.pinned))}>
          {s.pinned ? "Unpin" : "Pin"}
        </Item>
        {open.onRename ? (
          <Item icon={<Pencil {...ICON} />} onSelect={open.onRename}>
            Rename
          </Item>
        ) : null}
        <Item icon={<Tag {...ICON} />} onSelect={() => openPanel({ kind: "tags", id: s.id })}>
          Tags…
        </Item>
        {versions.length > 1 ? (
          <>
            <Separator />
            <Caption>Versions ({versions.length})</Caption>
            {versions.map(v => (
              <Item key={v.id} icon={<History {...ICON} />} checked={v.tip} onSelect={() => go({ kind: "file", path: v.path, cwd: v.cwd })}>
                <span className="truncate">
                  {age(v.created)} · {v.title || "Untitled"}
                </span>
              </Item>
            ))}
          </>
        ) : null}
        <Separator />
        <Caption>Export</Caption>
        {(["html", "md", "json"] as const).map(f => (
          <Item key={f} icon={<Download {...ICON} />} onSelect={() => downloadSession(s.id, f)}>
            {{ html: "HTML", md: "Markdown", json: "JSON" }[f]}
          </Item>
        ))}
        <Separator />
        <Caption>Move to folder</Caption>
        <Item icon={<FolderMinus {...ICON} />} checked={s.folderId === null} onSelect={() => fail(actions.move(s.id, null))}>
          No folder
        </Item>
        {lib.folders.map(f => (
          <Item key={f.id} icon={<Folder {...ICON} />} checked={s.folderId === f.id} onSelect={() => fail(actions.move(s.id, f.id))}>
            {f.name}
          </Item>
        ))}
        <Separator />
        <Item icon={s.archived ? <ArchiveRestore {...ICON} /> : <Archive {...ICON} />} onSelect={() => fail(actions.archive(s.id, !s.archived))}>
          {s.archived ? "Restore from Archive" : "Archive"}
        </Item>
        <Item danger icon={<Trash2 {...ICON} />} onSelect={() => openPanel({ kind: "delete", id: s.id, title: s.title, path: s.path })}>
          Delete permanently…
        </Item>
      </>
    );
  } else {
    const scope = open.id;
    const project = scope.startsWith("project:") ? scope.slice(8) : null;
    const folder = project ? undefined : lib.folders.find(f => f.id === scope);
    if (!project && !folder) return null;
    const kind = project ? "project" : "folder";
    const archived = lib.archivedScopes.includes(scope);
    const count = lib.sessions.filter(s => s.tip && (project ? s.cwd === project : s.folderId === scope)).length;
    label = `${folder?.name ?? projectName(project ?? "")} (${count})`;
    items = (
      <>
        <Item icon={<ArrowUpRight {...ICON} />} onSelect={() => go({ kind: "library", folderId: scope })}>
          Open {kind}
        </Item>
        {open.onRename ? (
          <Item icon={<Pencil {...ICON} />} onSelect={open.onRename}>
            Rename folder
          </Item>
        ) : null}
        {folder ? (
          <Item icon={<SlidersHorizontal {...ICON} />} onSelect={() => openPanel({ kind: "defaults", folderId: folder.id })}>
            Defaults…
          </Item>
        ) : null}
        <Separator />
        <Item icon={archived ? <ArchiveRestore {...ICON} /> : <Archive {...ICON} />} onSelect={() => fail(actions.archiveScope(scope, !archived))}>
          {archived ? `Restore ${kind} from Archive` : `Archive ${kind}`}
        </Item>
        {folder ? (
          <Item
            danger
            icon={<Trash2 {...ICON} />}
            onSelect={() => {
              if (window.confirm(`Delete folder “${folder.name}”? Its sessions move back to “No folder”.`)) fail(actions.deleteFolder(folder.id));
            }}
          >
            Delete folder
          </Item>
        ) : null}
      </>
    );
  }

  return (
    <div
      ref={box}
      role="menu"
      aria-label={label}
      className="fixed z-[3000] max-h-[calc(100dvh-16px)] w-60 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain border border-[var(--shell-border)] bg-surface/95 py-1 shadow-[0_12px_40px_#00000080,inset_0_1px_0_#FFFFFF12] backdrop-blur-xl"
      style={{ left: open.x, top: open.y }}
      onContextMenu={e => e.preventDefault()}
    >
      <Caption>{label}</Caption>
      {items}
    </div>
  );
}

export const SessionMenuHost = () => (
  <>
    <MenuHost />
    <PanelHost />
  </>
);
