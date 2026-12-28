// Modal panels opened from menus and toolbars: tags, permanent delete, folder defaults. One host, mounted with SessionMenuHost.
import { X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import GlideSelect from "../components/reactbits/GlideSelect/GlideSelect";
import { api } from "../lib/api";
import { go, useView } from "../lib/nav";
import type { ApprovalMode, FolderDefaults } from "../lib/protocol";
import { errText } from "../lib/util";
import { useMedia } from "../shell/prefs";
import { usePalette } from "../shell/colors";
import { actions, useLibrary } from "./store";

type Panel = { kind: "tags"; id: string } | { kind: "delete"; id: string; title: string; path: string } | { kind: "defaults"; folderId: string };
let current: Panel | null = null;
const subs = new Set<() => void>();
export const openPanel = (p: Panel | null) => {
  current = p;
  for (const f of subs) f();
};

/** Starts a browser download of a session export. */
export function downloadSession(id: string, format: Parameters<typeof api.exportUrl>[1]) {
  const a = document.createElement("a");
  a.href = api.exportUrl(id, format);
  a.download = "";
  a.click();
}

const btn = "cursor-target inline-flex h-9 items-center justify-center px-4 pointer-coarse:h-11 outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      data-lenis-prevent
      aria-labelledby="panel-title"
      onCancel={e => (e.preventDefault(), onClose())}
      className="glass m-auto max-h-[calc(100dvh-1.5rem)] w-[min(30rem,calc(100vw-1.5rem))] flex-col overflow-visible border border-line bg-surface p-0 text-fg open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="flex shrink-0 items-center border-b border-line px-4 py-3 pointer-coarse:py-1.5">
        <h2 id="panel-title" className="t-section min-w-0 flex-1 truncate">
          {title}
        </h2>
        <button type="button" aria-label="Close" className="ghost cursor-target grid h-7 w-7 place-items-center pointer-coarse:size-11" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
    </dialog>
  );
}

const Err = ({ text }: { text: string }) =>
  text ? (
    <p role="alert" className="t-meta mt-2 break-words text-err">
      {text}
    </p>
  ) : null;

function TagsPanel({ id }: { id: string }) {
  const { lib } = useLibrary();
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const s = lib?.sessions.find(x => x.id === id);
  if (!s) return null;
  const all = [...new Set(lib?.sessions.flatMap(x => x.tags))].sort();
  const t = text.trim().toLowerCase();
  const suggestions = all.filter(x => !s.tags.includes(x) && x.includes(t)).slice(0, 12);
  const save = (tags: string[]) => actions.setTags(id, tags).then(() => setErr(""), (e: unknown) => setErr(errText(e)));
  const add = (name: string) => {
    const n = name.trim().toLowerCase();
    setText("");
    if (n && !s.tags.includes(n)) void save([...s.tags, n]);
  };
  return (
    <>
      <ul className="mb-3 flex min-h-7 flex-wrap gap-1.5 pointer-coarse:flex-col pointer-coarse:items-stretch" aria-label="Tags">
        {s.tags.length === 0 ? <li className="t-meta">No tags yet.</li> : null}
        {s.tags.map(x => (
          <li key={x} className="badge inline-flex items-center gap-1 px-2 py-0.5 text-xs pointer-coarse:min-h-11 pointer-coarse:justify-between pointer-coarse:py-0 pointer-coarse:pr-0 pointer-coarse:pl-3">
            {x}
            <button type="button" aria-label={`Remove tag ${x}`} className="cursor-target grid place-items-center text-muted hover:text-err pointer-coarse:size-11" onClick={() => void save(s.tags.filter(y => y !== x))}>
              <X size={12} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <input
        autoFocus
        aria-label="Add tag"
        placeholder="Add a tag, press Enter"
        maxLength={32}
        value={text}
        spellCheck={false}
        onChange={e => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
        onKeyDown={e => {
          if (e.key === "Enter") (e.preventDefault(), add(text));
          else if (e.key === "Backspace" && !text && s.tags.length) void save(s.tags.slice(0, -1));
        }}
        className="field cursor-target w-full text-[13px] pointer-coarse:h-11 pointer-coarse:text-base"
      />
      {suggestions.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Existing tags">
          <span className="t-meta">Existing:</span>
          {suggestions.map(x => (
            <button key={x} type="button" className="ghost cursor-target h-6 px-2 text-xs pointer-coarse:h-11 pointer-coarse:px-3" onClick={() => add(x)}>
              {x}
            </button>
          ))}
        </div>
      ) : null}
      <Err text={err} />
    </>
  );
}

function DeletePanel({ id, title, path, onClose }: { id: string; title: string; path: string; onClose: () => void }) {
  const view = useView();
  const { lib } = useLibrary();
  const versions = lib?.sessions.find(x => x.id === id)?.versions ?? 1;
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await actions.deleteSession(id);
      if (view.kind === "file" && view.path === path) go({ kind: "library" });
      onClose();
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };
  return (
    <>
      <p className="t-body break-words">
        Delete “{title || "Untitled"}” permanently? This removes the session file and its artifacts from disk, so it also disappears from <code className="font-mono">omp -r</code>. It cannot be undone.
      </p>
      {versions > 1 ? <p className="t-body mt-2 break-words text-muted">This chat has {versions} versions. Only this file is deleted; the next newest version becomes the chat’s row. Older versions are never deleted by Anvil.</p> : null}
      <Err text={err} />
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" autoFocus className={`${btn} ghost`} onClick={onClose}>
          Cancel
        </button>
        <button type="button" disabled={busy} className={`${btn} cta !bg-err/80`} onClick={() => void run()}>
          {busy ? "Deleting…" : "Delete permanently"}
        </button>
      </div>
    </>
  );
}

const INHERIT = "inherit";
const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max", "auto"];
const APPROVAL: [ApprovalMode, string][] = [
  ["always-ask", "Auto-approves reads; asks before every write and command."],
  ["always-ask-cached", "Like always-ask, but also asks before reading files not yet granted; remembers grants."],
  ["write", "Auto-approves reads and writes; asks before running commands."],
  ["yolo", "Approves everything; never asks."],
];

export function describeDefaults(d?: FolderDefaults): string {
  return [d?.model, d?.thinking && `thinking ${d.thinking}`, d?.approvalMode].filter(Boolean).join(" · ");
}

function DefaultsPanel({ folderId, onClose }: { folderId: string; onClose: () => void }) {
  const { lib } = useLibrary();
  const coarse = useMedia("(pointer: coarse)");
  const glide = { ...usePalette().glide, radius: 0, size: coarse ? "lg" : "sm", showTags: false } as const;
  const folder = lib?.folders.find(f => f.id === folderId);
  const [roles, setRoles] = useState<string[]>([]);
  const [d, setD] = useState<FolderDefaults>(folder?.defaults ?? {});
  const [err, setErr] = useState("");
  useEffect(() => {
    api.roles().then(r => setRoles(Object.keys(r)), (e: unknown) => setErr(errText(e)));
  }, []);
  const pick = <K extends keyof FolderDefaults>(k: K, v: string) => setD(({ [k]: _, ...rest }) => (v === INHERIT ? rest : { ...rest, [k]: v }));
  const save = (next: FolderDefaults) => actions.setFolderDefaults(folderId, next).then(onClose, (e: unknown) => setErr(errText(e)));
  const opts = (xs: string[]) => [{ value: INHERIT, label: "inherit" }, ...xs.map(x => ({ value: x, label: x }))];
  const field = (label: string, control: ReactNode) => (
    <div className="flex flex-col gap-1">
      <span className="eyebrow">{label}</span>
      {control}
    </div>
  );
  const model = d.model && !roles.includes(d.model) ? [...roles, d.model] : roles;
  return (
    <>
      <div className="flex flex-col gap-3">
        {field("Model (role)", <GlideSelect {...glide} ariaLabel="Model" menuWidth={240} value={d.model ?? INHERIT} options={opts(model)} onChange={v => pick("model", v)} />)}
        {field("Thinking", <GlideSelect {...glide} ariaLabel="Thinking" menuWidth={240} value={d.thinking ?? INHERIT} options={opts(THINKING)} onChange={v => pick("thinking", v)} />)}
        {field("Approval mode", <GlideSelect {...glide} ariaLabel="Approval mode" menuWidth={240} value={d.approvalMode ?? INHERIT} options={opts(APPROVAL.map(a => a[0]))} onChange={v => pick("approvalMode", v)} />)}
      </div>
      <dl className="t-meta mt-3 space-y-1">
        {APPROVAL.map(([m, text]) => (
          <div key={m}>
            <dt className="inline font-mono text-muted">{m}</dt> <dd className="inline">{text}</dd>
          </div>
        ))}
      </dl>
      <p className="t-meta mt-2">“inherit” keeps omp’s own setting. Defaults apply to new sessions started in this folder.</p>
      <Err text={err} />
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={`${btn} ghost`} onClick={() => void save({})}>
          Clear all
        </button>
        <button type="button" className={`${btn} cta`} onClick={() => void save(d)}>
          Save
        </button>
      </div>
    </>
  );
}

export function PanelHost() {
  const p = useSyncExternalStore(cb => (subs.add(cb), () => subs.delete(cb)), () => current);
  if (!p) return null;
  const close = () => openPanel(null);
  const title = p.kind === "tags" ? "Tags" : p.kind === "delete" ? "Delete permanently" : "Folder defaults";
  return (
    <Modal key={p.kind} title={title} onClose={close}>
      {p.kind === "tags" ? <TagsPanel id={p.id} /> : null}
      {p.kind === "delete" ? <DeletePanel id={p.id} title={p.title} path={p.path} onClose={close} /> : null}
      {p.kind === "defaults" ? <DefaultsPanel folderId={p.folderId} onClose={close} /> : null}
    </Modal>
  );
}
