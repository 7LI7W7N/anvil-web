import { Check, ChevronLeft, Copy, Download, ExternalLink, EyeOff, File, FileCode, FileImage, FileJson, FileText, Folder, RefreshCw, Eye } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ICON, useCopy } from "../chat/MessageActions";
import { Prose } from "../chat/Transcript";
import { useSession } from "../lib/live";
import { touchedFiles } from "./touched";

type Entry = { name: string; kind: "file" | "dir"; size: number; modified: number };
type Listing = { path: string; entries: Entry[] };

const q = encodeURIComponent;
const url = (op: "list" | "read", cwd: string, path: string, extra = "") => `/api/fs/${op}?cwd=${q(cwd)}&path=${q(path)}${extra}`;
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const ext = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

const IMAGE = /^(png|jpe?g|gif|webp|avif|bmp|ico)$/;
const CODE = /^(tsx?|jsx?|mjs|cjs|py|rs|go|java|c|h|cpp|hpp|cs|rb|php|sh|ps1|css|scss|html?|svg|yml|yaml|toml|sql|lua|kt|swift)$/;

function fileIcon(e: Entry): ReactNode {
  const e2 = ext(e.name);
  const I = e.kind === "dir" ? Folder : IMAGE.test(e2) ? FileImage : e2 === "json" ? FileJson : CODE.test(e2) ? FileCode : /^(md|mdx|markdown|txt|log)$/.test(e2) ? FileText : File;
  return <I {...ICON} className={e.kind === "dir" ? "shrink-0 text-accent-soft" : "shrink-0 text-muted"} />;
}

function size(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const iconBtn =
  "cursor-target ghost inline-grid h-8 w-8 shrink-0 place-items-center outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

// Agent-written pages are untrusted: no network (and no same-origin) from inside the preview. The CSP goes first (after a
// leading doctype only, so standards mode survives); nothing in the page can run before it.
const withCsp = (html: string) => html.replace(/^(\s*<!doctype[^>]*>)?/i, `$1${CSP}`);
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">`;

type Load = { kind: "loading" } | { kind: "error"; status: number; message: string } | { kind: "text"; text: string } | { kind: "image" };

function useFile(cwd: string, path: string, version: number): Load {
  const isImage = IMAGE.test(ext(path));
  const [st, setSt] = useState<Load>({ kind: "loading" });
  useEffect(() => {
    if (!cwd) return undefined;
    if (isImage) return setSt({ kind: "image" });
    const ctl = new AbortController();
    fetch(url("read", cwd, path), { signal: ctl.signal })
      .then(async (res) => (res.ok ? setSt({ kind: "text", text: await res.text() }) : setSt({ kind: "error", status: res.status, message: await res.text() })))
      .catch((e: unknown) => ctl.signal.aborted || setSt({ kind: "error", status: 0, message: e instanceof Error ? e.message : String(e) }));
    return () => ctl.abort();
  }, [cwd, path, isImage, version]);
  return st;
}

function Code({ text }: { text: string }) {
  const lines = useMemo(() => text.replace(/\r\n/g, "\n").split("\n"), [text]);
  const nums = useMemo(() => lines.map((_, i) => i + 1).join("\n"), [lines]);
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-bg py-2 font-code text-xs leading-[1.5]">
      <div className="flex min-w-max">
        <pre aria-hidden className="sticky left-0 shrink-0 bg-bg px-2 text-right text-muted/60 select-none">{nums}</pre>
        <pre className="pr-4 pl-2 whitespace-pre">{lines.join("\n")}</pre>
      </div>
    </div>
  );
}

function Preview({ cwd, path, version }: { cwd: string; path: string; version: number }) {
  const st = useFile(cwd, path, version);
  const kind = ext(path);
  const rendered = /^(md|mdx|markdown|html?|svg)$/.test(kind);
  const [source, setSource] = useState(false);
  const [copied, copy] = useCopy();
  const raw = url("read", cwd, path);
  const abs = `${cwd.replace(/[\\/]+$/, "")}/${path}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
        {rendered ? (
          <div role="tablist" aria-label="Preview mode" className="mr-auto flex">
            <button type="button" role="tab" aria-selected={!source} onClick={() => setSource(false)} className="tab cursor-target">
              Preview
            </button>
            <button type="button" role="tab" aria-selected={source} onClick={() => setSource(true)} className="tab cursor-target">
              Source
            </button>
          </div>
        ) : (
          <span className="mr-auto" />
        )}
        <button type="button" className={iconBtn} aria-label="Copy path" title="Copy path" onClick={() => copy(abs)}>
          {copied ? <Check {...ICON} /> : <Copy {...ICON} />}
        </button>
        <a className={iconBtn} href={`${raw}&download=1`} download={path.split("/").pop()} aria-label="Download" title="Download">
          <Download {...ICON} />
        </a>
        <a className={iconBtn} href={raw} target="_blank" rel="noreferrer noopener" aria-label="Open raw" title="Open raw">
          <ExternalLink {...ICON} />
        </a>
      </div>
      {st.kind === "loading" ? <p className="p-3 t-meta">loading…</p> : null}
      {st.kind === "error" ? (
        <p role="alert" className="p-3 font-mono text-xs text-warn">
          {st.status === 413 ? "Too large to preview (limit 1 MB)." : st.status === 415 ? "Binary file, no preview." : st.message || "Could not read file."}
          {st.status === 413 || st.status === 415 ? <span className="text-muted"> Use download.</span> : null}
        </p>
      ) : null}
      {st.kind === "image" ? (
        <div className="min-h-0 flex-1 overflow-auto bg-[repeating-conic-gradient(var(--color-surface)_0%_25%,var(--color-bg)_0%_50%)] [background-size:16px_16px] p-3">
          <img src={`${raw}&v=${version}`} alt={path} className="mx-auto max-h-full max-w-full object-contain" />
        </div>
      ) : null}
      {st.kind === "text" && rendered && !source ? (
        /^(md|mdx|markdown)$/.test(kind) ? (
          <div className="min-h-0 flex-1 overflow-auto p-3">
            <Prose text={st.text} />
          </div>
        ) : (
          <iframe
            title={`Preview of ${path}`}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={withCsp(kind === "svg" ? `<!doctype html><head></head><body style="margin:0;display:grid;place-items:center;min-height:100vh">${st.text}` : st.text)}
            className="min-h-0 w-full flex-1 border-0 bg-white"
          />
        )
      ) : null}
      {st.kind === "text" && (!rendered || source) ? <Code text={st.text} /> : null}
    </div>
  );
}

export function FilesPanel({ cwd, sessionKey }: { cwd: string; sessionKey?: string }) {
  const [dir, setDir] = useState("");
  const [file, setFile] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState("");
  const [tick, setTick] = useState(0);
  const [list, setList] = useState<{ cwd: string; dir: string; data?: Listing; error?: string } | null>(null);

  // Read-only view of the live session: which files its edit/write calls touched, and how many.
  const s = useSession(sessionKey ?? "");
  const touched = useMemo(() => (sessionKey ? touchedFiles(s.messages, s.tools, cwd) : new Map<string, Set<string>>()), [sessionKey, s.messages, s.tools, cwd]);
  const touchedTotal = useMemo(() => [...touched.values()].reduce((n, ids) => n + ids.size, 0), [touched]);
  const fileVersion = file ? (touched.get(file)?.size ?? 0) : 0;

  useEffect(() => {
    setDir("");
    setFile(null);
    setFilter("");
  }, [cwd]);
  useEffect(() => {
    if (!cwd) return undefined;
    const ctl = new AbortController();
    fetch(url("list", cwd, dir, all ? "&all=1" : ""), { signal: ctl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
        setList({ cwd, dir, data: (await res.json()) as Listing });
      })
      .catch((e: unknown) => ctl.signal.aborted || setList({ cwd, dir, error: e instanceof Error ? e.message : String(e) }));
    return () => ctl.abort();
  }, [cwd, dir, all, tick, touchedTotal]);

  const here = list && list.cwd === cwd && list.dir === dir ? list : null;
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return here?.data?.entries.filter((e) => !f || e.name.toLowerCase().includes(f)) ?? [];
  }, [here, filter]);
  const dotted = (path: string, isDir: boolean) => {
    for (const p of touched.keys()) if (p === path || (isDir && p.startsWith(`${path}/`))) return true;
    return false;
  };

  const crumbs = dir ? dir.split("/") : [];
  const root = cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;
  const goDir = (d: string) => (setDir(d), setFile(null), setFilter(""));

  return (
    <section aria-label="Project files" className="flex h-full min-h-0 min-w-0 flex-col bg-surface text-sm">
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
        {file ? (
          <button type="button" className={iconBtn} aria-label="Back to file list" title="Back" onClick={() => setFile(null)}>
            <ChevronLeft {...ICON} />
          </button>
        ) : null}
        <nav aria-label="Breadcrumb" className="min-w-0 flex-1 overflow-x-auto">
          <ol className="flex w-max items-center gap-1 t-meta">
            <li>
              <button type="button" onClick={() => goDir("")} title={cwd} className="cursor-target px-1 py-1 text-accent-soft hover:underline [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11">
                {root}
              </button>
            </li>
            {crumbs.map((c, i) => (
              <li key={i} className="flex items-center gap-1">
                <span aria-hidden className="text-muted">/</span>
                <button type="button" onClick={() => goDir(crumbs.slice(0, i + 1).join("/"))} className="cursor-target px-1 py-1 hover:underline [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11">
                  {c}
                </button>
              </li>
            ))}
            {file ? (
              <li className="flex items-center gap-1" aria-current="page">
                <span aria-hidden className="text-muted">/</span>
                <span className="px-1 text-fg">{file.split("/").pop()}</span>
              </li>
            ) : null}
          </ol>
        </nav>
        <button type="button" className={iconBtn} aria-label="Refresh" title="Refresh" onClick={() => setTick((t) => t + 1)}>
          <RefreshCw {...ICON} />
        </button>
      </div>

      {file ? (
        <Preview cwd={cwd} path={file} version={fileVersion + tick * 1000} />
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
            <input
              type="search"
              aria-label="Filter files"
              placeholder="Filter…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="field min-w-0 flex-1 [@media(pointer:coarse)]:h-11"
            />
            <button type="button" className={iconBtn} aria-pressed={all} aria-label="Show .git and node_modules" title={all ? "Hide .git and node_modules" : "Show .git and node_modules"} onClick={() => setAll((a) => !a)}>
              {all ? <Eye {...ICON} /> : <EyeOff {...ICON} />}
            </button>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto py-1">
            {dir ? (
              <li>
                <button type="button" onClick={() => goDir(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "")} className="cursor-target flex w-full items-center gap-2 px-3 py-1.5 text-left text-muted hover:bg-raised hover:text-fg [@media(pointer:coarse)]:min-h-11">
                  <Folder {...ICON} className="shrink-0" />
                  <span className="text-[13px] text-fg">..</span>
                </button>
              </li>
            ) : null}
            {shown.map((e) => {
              const path = join(dir, e.name);
              return (
                <li key={e.name}>
                  <button
                    type="button"
                    onClick={() => (e.kind === "dir" ? goDir(path) : setFile(path))}
                    className="cursor-target flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-raised [@media(pointer:coarse)]:min-h-11"
                  >
                    {fileIcon(e)}
                    <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{e.name}</span>
                    {dotted(path, e.kind === "dir") ? (
                      <span className="grid shrink-0 place-items-center" title="Changed in this session">
                        <span aria-hidden className="h-1.5 w-1.5 bg-ok" />
                        <span className="sr-only">changed in this session</span>
                      </span>
                    ) : null}
                    {e.kind === "file" ? <span className="shrink-0 t-meta">{size(e.size)}</span> : null}
                  </button>
                </li>
              );
            })}
            {here?.error ? (
              <li role="alert" className="px-3 py-2 font-mono text-xs text-err">
                {here.error}
              </li>
            ) : null}
            {!here ? <li className="px-3 py-2 t-meta">loading…</li> : null}
            {here?.data && !shown.length ? <li className="px-3 py-2 t-meta">{filter ? "no match" : "empty folder"}</li> : null}
          </ul>
        </>
      )}
    </section>
  );
}
