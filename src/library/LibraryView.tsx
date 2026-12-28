import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { Archive, ArchiveRestore, Check, FolderPlus, GripVertical, MoreHorizontal, Pencil, Pin, PinOff, Plus, Search, SlidersHorizontal, Tag, Trash2, X } from "lucide-react";
import GlideSelect from "../components/reactbits/GlideSelect/GlideSelect";
import { api } from "../lib/api";
import { useLiveSessions } from "../lib/live";
import { go } from "../lib/nav";
import { arrange } from "../lib/order";
import type { Folder, LibrarySession, SearchHit } from "../lib/protocol";
import { errText } from "../lib/util";
import { NewSessionComposer } from "../chat/NewSession";
import { ProjectPicker } from "../shell/Home";
import { useMedia } from "../shell/prefs";
import { usePalette } from "../shell/colors";
import { describeDefaults, openPanel } from "./Panels";
import { openScopeMenu, openSessionMenu } from "./SessionMenu";
import { actions, age, bucket, drag, inScope, isHidden, liveKeyFor, projectName, size, useLibrary } from "./store";

const NONE = "none";
const NEW = "__new";
/** Session rows: one column, two on 4K-class screens so a row never stretches past a readable width. */
const GRID = "min-[3000px]:grid min-[3000px]:grid-cols-2 min-[3000px]:gap-x-8";

/** Wrap matched query terms in <mark>; plain React nodes, no HTML injection. */
function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query.split(/\s+/).filter(Boolean).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${terms.join("|")})`, "i"));
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <mark key={i} className="bg-accent/25 text-accent-soft">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
  );
}

const iconBtn =
  "cursor-target inline-flex h-8 w-8 shrink-0 pointer-coarse:size-11 items-center justify-center text-muted hover:bg-white/10 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent";

function Row({
  s,
  folders,
  liveKey,
  hit,
  query,
  onNewFolder,
  onSortDrop,
  canDelete,
}: {
  s: LibrarySession;
  folders: Folder[];
  liveKey?: string;
  hit?: SearchHit;
  query: string;
  onNewFolder: (sessionId: string) => void;
  /** Set when this row sits in a hand-arranged group: called with the drop side. */
  onSortDrop?: (after: boolean) => void;
  canDelete?: boolean;
}) {
  const pal = usePalette();
  const coarse = useMedia("(pointer: coarse)");
  const [dropSide, setDropSide] = useState<"before" | "after" | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(s.title);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) rowRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const open = () => (liveKey ? go({ kind: "live", key: liveKey }) : go({ kind: "file", path: s.path, cwd: s.cwd }));
  const startEdit = () => {
    setTitle(s.title);
    setError(null);
    setEditing(true);
  };
  const save = async () => {
    const t = title.trim();
    if (!t || t === s.title) return setEditing(false);
    setBusy(true);
    try {
      await actions.rename(s.id, t);
      setError(null);
      setEditing(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const togglePin = () => void actions.pin(s.id, !s.pinned).catch((e: unknown) => setError(errText(e)));

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Enter") open();
    else if (e.key === "F2") startEdit();
    else if (e.key === "p") togglePin();
    else return;
    e.preventDefault();
  };

  return (
    <div
      data-row
      ref={rowRef}
      tabIndex={0}
      draggable={!editing}
      onDragStart={(e: DragEvent) => {
        drag.id = s.id;
        e.dataTransfer.setData("text/plain", s.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={() => (drag.id = null)}
      onContextMenu={e => !editing && openSessionMenu(e, s.id, startEdit)}
      onDragOver={
        onSortDrop &&
        ((e: DragEvent<HTMLDivElement>) => {
          if (!drag.id || drag.id === s.id) return;
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          setDropSide(e.clientY > r.top + r.height / 2 ? "after" : "before");
        })
      }
      onDragLeave={onSortDrop && (() => setDropSide(null))}
      onDrop={
        onSortDrop &&
        ((e: DragEvent<HTMLDivElement>) => {
          e.preventDefault();
          setDropSide(null);
          if (!drag.id || drag.id === s.id) return;
          const r = e.currentTarget.getBoundingClientRect();
          onSortDrop(e.clientY > r.top + r.height / 2);
        })
      }
      onKeyDown={onKey}
      onClick={e => {
        if (!editing && !(e.target as HTMLElement).closest("button,input,[role=listbox],[role=combobox]")) open();
      }}
      className={`group cursor-target flex items-center gap-2 border-b border-line px-3 py-2 outline-none pointer-coarse:min-h-14 hover:bg-white/[0.022] focus-visible:bg-white/[0.06] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:gap-3 ${
        dropSide === "before" ? "shadow-[inset_0_2px_0_0_var(--color-accent-soft)]" : dropSide === "after" ? "shadow-[inset_0_-2px_0_0_var(--color-accent-soft)]" : ""
      }`}
    >
      {onSortDrop ? <GripVertical size={14} aria-hidden="true" className="hidden shrink-0 cursor-grab text-muted/60 sm:block" /> : null}
      <div className="min-w-0 flex-1">
        {editing ? (
          <div className="flex items-center gap-1">
            <input
              autoFocus
              aria-label="Session title"
              value={title}
              disabled={busy}
              onChange={e => setTitle(e.target.value)}
              onKeyDown={e => {
                e.stopPropagation();
                if (e.key === "Enter") void save();
                else if (e.key === "Escape") setEditing(false);
              }}
              className="h-8 min-w-0 flex-1 border border-line bg-bg px-2 text-sm text-fg outline-none focus:border-accent pointer-coarse:h-11 pointer-coarse:text-base"
            />
            <button type="button" aria-label="Save title" className={iconBtn} onClick={() => void save()}>
              <Check size={14} />
            </button>
            <button type="button" aria-label="Cancel rename" className={iconBtn} onClick={() => setEditing(false)}>
              <X size={14} />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="t-row truncate" title={s.title || undefined}>
              {hit?.field === "title" ? <Highlight text={s.title} query={query} /> : s.title || "Untitled"}
            </span>
            {s.pinned && <Pin size={12} className="shrink-0 text-accent-soft" aria-label="Pinned" />}
            {liveKey && <span className="badge shrink-0 px-1.5">LIVE</span>}
          </div>
        )}
        {error && (
          <div role="alert" className="t-meta mt-0.5 text-err">
            {error}
          </div>
        )}
        <div className="t-meta mt-0.5 flex min-w-0 gap-2">
          <span className="truncate" title={s.cwd}>
            {projectName(s.cwd)}
          </span>
          <span className="shrink-0">{age(s.modified)}</span>
          <span className="shrink-0">{size(s.size)}</span>
        </div>
        {s.tags.length ? (
          <div className="mt-1 flex flex-wrap gap-1 pointer-coarse:mt-0 pointer-coarse:flex-nowrap pointer-coarse:gap-0 pointer-coarse:overflow-x-auto" aria-label="Tags">
            {s.tags.map(t => (
              <button key={t} type="button" className="group/tag cursor-target flex shrink-0 items-center pointer-coarse:min-h-11 pointer-coarse:px-1" onClick={() => go({ kind: "library", folderId: `tag:${t}` })}>
                <span className="badge px-1.5 text-[11px] group-hover/tag:text-accent-soft">{t}</span>
              </button>
            ))}
          </div>
        ) : null}
        {hit && hit.field !== "title" && (
          <div className="t-meta mt-1 line-clamp-2 break-words">
            <span className="mr-1 font-semibold text-accent-soft">{hit.field}</span>
            <Highlight text={hit.snippet} query={query} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-1">
        <button type="button" aria-label={s.pinned ? "Unpin" : "Pin"} aria-pressed={s.pinned} className={`${iconBtn} max-sm:hidden`} onClick={togglePin}>
          {s.pinned ? <PinOff size={14} /> : <Pin size={14} />}
        </button>
        <button type="button" aria-label="Rename" className={`${iconBtn} max-sm:hidden`} onClick={startEdit}>
          <Pencil size={14} />
        </button>
        {canDelete ? (
          <button type="button" aria-label="Delete permanently" title="Delete permanently…" className={`${iconBtn} hover:!text-err max-sm:hidden`} onClick={() => openPanel({ kind: "delete", id: s.id, title: s.title, path: s.path })}>
            <Trash2 size={14} />
          </button>
        ) : null}
        <div className="max-sm:hidden">
        <GlideSelect
          size={coarse ? "lg" : "sm"}
          radius={0}
          menuWidth={176}
          align="right"
          ariaLabel="Move to folder"
          placeholder="Move to…"
          showTags={false}
          {...pal.glide}
          value={s.folderId ?? NONE}
          options={[{ value: NONE, label: "No folder" }, ...folders.map(f => ({ value: f.id, label: f.name })), { value: NEW, label: "New folder…" }]}
          onChange={v => {
            if (v === NEW) return onNewFolder(s.id);
            void actions.move(s.id, v === NONE ? null : v).catch((e: unknown) => setError(errText(e)));
          }}
        />
        </div>
        {/* Same menu as right-click; touch screens have no right-click. */}
        <button type="button" aria-label="More actions" aria-haspopup="menu" className={iconBtn} onClick={e => openSessionMenu(e, s.id, startEdit)}>
          <MoreHorizontal size={14} />
        </button>
      </div>
    </div>
  );
}

function FolderEditor({ initial, label, onDone, onCancel }: { initial: string; label: string; onDone: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const n = name.trim();
    if (!n) return onCancel();
    try {
      await onDone(n);
    } catch (e) {
      setError(errText(e));
    }
  };
  return (
    <div className="flex shrink-0 flex-col gap-1">
      <div className="flex items-center gap-1">
        <input
          autoFocus
          aria-label={label}
          placeholder={label}
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter") void submit();
            else if (e.key === "Escape") onCancel();
          }}
          className="h-8 w-48 border border-line bg-bg px-2 text-sm text-fg outline-none focus:border-accent pointer-coarse:h-11 pointer-coarse:text-base"
        />
        <button type="button" aria-label="Save folder" className={iconBtn} onClick={() => void submit()}>
          <Check size={14} />
        </button>
        <button type="button" aria-label="Cancel" className={iconBtn} onClick={onCancel}>
          <X size={14} />
        </button>
      </div>
      {error && (
        <div role="alert" className="t-meta text-err">
          {error}
        </div>
      )}
    </div>
  );
}

type Edit = { kind: "new"; moveId?: string } | { kind: "rename"; id: string } | null;

/** Archive / restore a whole folder or project. Archiving leaves the view: its sessions are now under Archive. */
function ScopeArchiveButton({ scope, kind, archived }: { scope: string; kind: "folder" | "project"; archived: boolean }) {
  const label = archived ? `Restore ${kind} from Archive` : `Archive ${kind}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={iconBtn}
      onClick={() => void actions.archiveScope(scope, !archived).then(() => !archived && go({ kind: "library", folderId: "archive" }))}
    >
      {archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
    </button>
  );
}

export function LibraryView({ folderId, query, rename }: { folderId?: string; query?: string; rename?: boolean }) {
  const { lib, error, loading, reload } = useLibrary();
  const live = useLiveSessions();
  const [text, setText] = useState(query ?? "");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit>(null);
  const [newHere, setNewHere] = useState(false);
  const [newCwd, setNewCwd] = useState("");
  const openNew = (fid: string) => {
    setNewHere(v => !v);
    if (!newCwd) {
      const last = lib?.sessions.find(s => s.folderId === fid);
      if (last) setNewCwd(last.cwd);
      else void api.info().then(i => setNewCwd(i.home));
    }
  };
  useEffect(() => {
    setNewHere(false);
    setNewCwd("");
  }, [folderId]);
  // Folder rename lives in the folder header: open that folder with `rename`, which opens its name editor. Projects are omp's, not renamable.
  const renameScope = (scope: string) => (scope.startsWith("project:") ? undefined : () => go({ kind: "library", folderId: scope, rename: true }));
  useEffect(() => {
    if (rename && folderId) setEdit({ kind: "rename", id: folderId });
  }, [rename, folderId]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (query !== undefined) setText(query);
  }, [query]);

  // Debounced search; a late response for an old query is dropped.
  useEffect(() => {
    const q = text.trim();
    if (!q) {
      setHits(null);
      setSearchError(null);
      return;
    }
    let stale = false;
    const t = setTimeout(() => {
      api
        .search(q)
        .then(h => !stale && (setHits(h), setSearchError(null)))
        .catch((e: unknown) => !stale && setSearchError(errText(e)));
    }, 150);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [text]);

  useEffect(() => {
    if (query !== undefined) input.current?.focus();
  }, [query]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || el?.closest("input,textarea,select,[contenteditable=true]")) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sessions = lib?.sessions ?? [];
  const archivedScopes = lib?.archivedScopes ?? [];
  const active = sessions.filter(s => !isHidden(s, archivedScopes));
  const folders = lib?.folders ?? [];
  const tags = [...new Set([...active.flatMap(s => s.tags), ...(folderId?.startsWith("tag:") ? [folderId.slice(4)] : [])])].sort();
  const tag = folderId?.startsWith("tag:") ? folderId.slice(4) : null;
  const byId = new Map(sessions.map(s => [s.id, s]));
  const scoped = sessions.filter(s => inScope(s, folderId, archivedScopes));
  const q = text.trim();
  const folder = folders.find(f => f.id === folderId);

  const rows: { s: LibrarySession; hit?: SearchHit }[] = [];
  // `scope` set = manually ordered group: rows reorder by drag and the order is saved for that scope.
  // `restore` set = an archived folder/project section in the Archive view (header gets a Restore button).
  const groups: { label: string; items: LibrarySession[]; scope?: string; restore?: string; kind?: "folder" | "project" }[] = [];
  if (q && hits) {
    for (const h of hits) {
      const s = byId.get(h.id);
      if (s && inScope(s, folderId, archivedScopes)) rows.push({ s, hit: h });
    }
  } else if (!q) {
    const add = (label: string, items: LibrarySession[], scope?: string) => items.length && groups.push({ label, items, scope });
    if (folderId === "pinned" || folder) {
      // Pinned view and folders: one hand-arranged list, no date buckets.
      add(folder?.name ?? "Pinned", arrange(scoped, lib?.order[folderId ?? ""]), folderId);
    } else if (folderId === "archive") {
      // One section per archived folder / project (restorable as a whole), then sessions archived on their own.
      const covered = new Set<string>();
      for (const key of archivedScopes) {
        const f = folders.find(x => x.id === key);
        const members = scoped.filter(s => (f ? s.folderId === key : `project:${s.cwd}` === key));
        members.forEach(s => covered.add(s.id));
        groups.push({ label: f?.name ?? projectName(key.slice(8)), items: members, restore: key, kind: f ? "folder" : "project" });
      }
      add("Sessions", scoped.filter(s => !covered.has(s.id)));
    } else {
      add("Pinned", arrange(scoped.filter(s => s.pinned), lib?.order.pinned), "pinned");
      const rest = scoped.filter(s => !s.pinned);
      for (const label of ["Today", "Yesterday", "This week", "Earlier"]) add(label, rest.filter(s => bucket(s.modified) === label));
    }
  }

  // Reorder inside a manual group. Dropping a row from elsewhere also files it there (pin / move).
  const sortInto = (scope: string, items: LibrarySession[], overId: string, after: boolean) => {
    const id = drag.id;
    if (!id || id === overId) return;
    const join = items.some(s => s.id === id) ? Promise.resolve() : scope === "pinned" ? actions.pin(id, true) : actions.move(id, scope);
    const ids = items.map(s => s.id).filter(x => x !== id);
    ids.splice(ids.indexOf(overId) + (after ? 1 : 0), 0, id);
    void join.then(() => actions.reorder(scope, ids));
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if ((e.target as HTMLElement).closest("input,[role=listbox]")) return;
    const els = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    const next = els[i < 0 ? 0 : Math.min(els.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  /** `folder`: a folder chip, which can be dragged onto another folder chip to reorder folders. */
  const scopeChip = (id: string | undefined, label: string, count: number, droppable?: (sid: string) => void, folder?: boolean) => {
    const active = id === folderId;
    return (
      <button
        key={id ?? "all"}
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => go({ kind: "library", folderId: id })}
        onContextMenu={id && id !== "pinned" && id !== "archive" ? e => openScopeMenu(e, id, renameScope(id)) : undefined}
        draggable={folder}
        onDragStart={folder && id ? e => ((drag.folder = id), e.dataTransfer.setData("text/plain", id), (e.dataTransfer.effectAllowed = "move")) : undefined}
        onDragEnd={folder ? () => (drag.folder = null) : undefined}
        onDragOver={e => {
          if (drag.folder ? folder && drag.folder !== id : droppable) e.preventDefault();
        }}
        onDrop={e => {
          e.preventDefault();
          if (drag.folder) {
            // Chips flow left to right: dropping on the right half places the folder after this one.
            const r = e.currentTarget.getBoundingClientRect();
            if (folder && id && drag.folder !== id) void actions.moveFolder(drag.folder, id, e.clientX > r.left + r.width / 2);
          } else if (drag.id && droppable) droppable(drag.id);
        }}
        className={`cursor-target h-8 shrink-0 whitespace-nowrap px-3 pointer-coarse:h-11 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${active ? "bg-white/10 text-accent-soft" : "bg-white/[0.04] text-muted hover:bg-white/[0.08] hover:text-fg"}`}
      >
        {label} <span className="text-xs text-faint">({count})</span>
      </button>
    );
  };

  const project = folderId?.startsWith("project:") ? folderId.slice(8) : null;

  let body: ReactNode;
  if (!lib) {
    body = error ? (
      <div role="alert" className="t-body p-6 text-err">
        Could not load sessions: {error}{" "}
        <button type="button" className="cursor-target underline" onClick={() => void reload()}>
          Retry
        </button>
      </div>
    ) : (
      <div className="t-body p-6 text-muted">{loading ? "Loading sessions…" : ""}</div>
    );
  } else if (q) {
    body = searchError ? (
      <div role="alert" className="t-body p-6 text-err">
        Search failed: {searchError}
      </div>
    ) : !hits ? (
      <div className="t-body p-6 text-muted">Searching…</div>
    ) : rows.length === 0 ? (
      <div className="t-body p-6 text-muted">No sessions match “{q}”.</div>
    ) : (
      <div className={GRID}>{rows.map(({ s, hit }) => <Row key={s.id} s={s} hit={hit} query={q} folders={folders} liveKey={liveKeyFor(s, live)} onNewFolder={id => setEdit({ kind: "new", moveId: id })} />)}</div>
    );
  } else if (groups.length === 0) {
    body = <div className="t-body p-6 text-muted">{folderId === "archive" ? "Nothing archived. Right-click a session → Archive." : folderId ? "No sessions here yet." : "No sessions yet."}</div>;
  } else {
    body = groups.map(g => (
      <section key={g.restore ?? g.label}>
        <h2
          className="eyebrow mt-4 mb-2 flex items-center gap-2 px-3"
          onContextMenu={g.restore ? e => openScopeMenu(e, g.restore as string) : undefined}
        >
          {g.kind ? <Archive size={13} aria-hidden="true" /> : null}
          {g.label} <span className="font-normal text-faint">({g.items.length})</span>
          {g.kind ? <span className="font-normal">{g.kind}</span> : null}
          {g.restore ? (
            <button
              type="button"
              className="ghost cursor-target ml-auto flex h-7 items-center gap-1.5 px-2.5 text-xs font-medium text-fg pointer-coarse:h-11"
              onClick={() => void actions.archiveScope(g.restore as string, false)}
            >
              <ArchiveRestore size={13} aria-hidden="true" />
              Restore {g.kind}
            </button>
          ) : null}
        </h2>
        <div className={GRID}>
          {g.items.map(s => {
            const scope = g.scope;
            return (
              <Row
                key={s.id}
                s={s}
                folders={folders}
                query=""
                canDelete={folderId === "archive"}
                liveKey={liveKeyFor(s, live)}
                onNewFolder={id => setEdit({ kind: "new", moveId: id })}
                onSortDrop={scope ? after => sortInto(scope, g.items, s.id, after) : undefined}
              />
            );
          })}
        </div>
      </section>
    ));
  }

  return (
    <div className="mx-auto flex w-full max-w-[1080px] min-w-0 flex-col gap-3 px-3 pt-6 pb-24 min-[3000px]:max-w-[2000px]">
      <div className="flex h-[34px] items-center gap-2 border border-white/10 bg-bg px-2.5 pointer-coarse:h-11 focus-within:border-accent/40">
        <Search size={13} className="shrink-0 text-muted" aria-hidden />
        <input
          ref={input}
          aria-label="Search sessions"
          placeholder="Search titles, messages, projects…"
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Escape") {
              if (text) setText("");
              else input.current?.blur();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              list.current?.querySelector<HTMLElement>("[data-row]")?.focus();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none placeholder:text-muted pointer-coarse:-my-px pointer-coarse:h-11 pointer-coarse:text-base"
        />
        {text ? (
          <button type="button" aria-label="Clear search" className="cursor-target grid place-items-center text-muted hover:text-fg pointer-coarse:size-11 pointer-coarse:-mr-2.5" onClick={() => setText("")}>
            <X size={13} />
          </button>
        ) : (
          <kbd className="h-[18px] w-[18px] border border-white/10 bg-white/[0.04] text-center text-[10px] leading-[16px] font-bold text-muted max-sm:hidden">/</kbd>
        )}
      </div>

      <div className="-mx-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto px-3 sm:pointer-fine:mx-0 sm:pointer-fine:flex-wrap sm:pointer-fine:overflow-visible sm:pointer-fine:px-0">
        {scopeChip(undefined, "All", active.length, id => void actions.move(id, null))}
        {scopeChip("pinned", "Pinned", active.filter(s => s.pinned).length)}
        {folders.filter(f => !archivedScopes.includes(f.id) || f.id === folderId).map(f => scopeChip(f.id, f.name, active.filter(s => s.folderId === f.id).length, id => void actions.move(id, f.id), true))}
        {tags.map(t => scopeChip(`tag:${t}`, `#${t}`, active.filter(s => s.tags.includes(t)).length))}
        {project && scopeChip(folderId, projectName(project), scoped.length)}
        {scopeChip("archive", "Archive", sessions.filter(s => s.tip).length - active.length, id => void actions.archive(id, true))}
        {edit?.kind === "new" ? (
          <FolderEditor
            label="New folder name"
            initial=""
            onCancel={() => setEdit(null)}
            onDone={async name => {
              const f = await actions.createFolder(name);
              if (edit.moveId) await actions.move(edit.moveId, f.id);
              setEdit(null);
            }}
          />
        ) : (
          <button type="button" aria-label="New folder" title="New folder" className={iconBtn} onClick={() => setEdit({ kind: "new" })}>
            <FolderPlus size={14} />
          </button>
        )}
      </div>

      {folder && (
        <div className="flex flex-wrap items-center gap-2">
          {edit?.kind === "rename" && edit.id === folder.id ? (
            <FolderEditor label="Folder name" initial={folder.name} onCancel={() => setEdit(null)} onDone={async name => (await actions.renameFolder(folder.id, name), setEdit(null))} />
          ) : (
            <>
              <h1 className="t-title">{folder.name}</h1>
              {describeDefaults(folder.defaults) ? (
                <span className="badge max-w-[40ch] truncate px-2 py-0.5" title="Folder defaults">
                  {describeDefaults(folder.defaults)}
                </span>
              ) : null}
              <button type="button" aria-label="Rename folder" className={iconBtn} onClick={() => setEdit({ kind: "rename", id: folder.id })}>
                <Pencil size={14} />
              </button>
              <button type="button" aria-label="Folder defaults" title="Defaults…" className={iconBtn} onClick={() => openPanel({ kind: "defaults", folderId: folder.id })}>
                <SlidersHorizontal size={14} />
              </button>
              <ScopeArchiveButton scope={folder.id} kind="folder" archived={archivedScopes.includes(folder.id)} />
              <button type="button" className="ghost cursor-target ml-auto flex h-8 items-center gap-1.5 px-3 text-[13px] font-medium text-fg pointer-coarse:h-11" aria-expanded={newHere} onClick={() => openNew(folder.id)}>
                <Plus size={14} aria-hidden="true" />
                New session here
              </button>
              <button
                type="button"
                aria-label="Delete folder"
                className={iconBtn}
                onClick={() => {
                  if (window.confirm(`Delete folder “${folder.name}”? Its sessions move back to “No folder”.`)) {
                    void actions.deleteFolder(folder.id).then(() => go({ kind: "library" }));
                  }
                }}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      )}
      {folder && newHere ? (
        <section aria-label={`New session in ${folder.name}`} className="glass flex min-w-0 flex-col gap-3 p-4">
          <ProjectPicker cwd={newCwd} onPick={setNewCwd} />
          {/^([a-zA-Z]:[\\/]|\/|\\\\)/.test(newCwd) ? <NewSessionComposer cwd={newCwd} folderId={folder.id} /> : <p className="t-body text-muted">Pick a project or type an absolute path to start.</p>}
        </section>
      ) : null}
      {project && folderId && (
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="t-title" title={project}>
            {projectName(project)}
          </h1>
          <ScopeArchiveButton scope={folderId} kind="project" archived={archivedScopes.includes(folderId)} />
        </div>
      )}
      {tag && (
        <div className="flex items-center gap-2">
          <Tag size={18} aria-hidden="true" className="text-accent-soft" />
          <h1 className="t-title">{tag}</h1>
        </div>
      )}
      {lib && error && (
        <div role="alert" className="text-xs text-err">
          {error}
        </div>
      )}

      <div ref={list} onKeyDown={onListKey} className="-mx-3 min-w-0 border-t border-line">
        {body}
      </div>
    </div>
  );
}
