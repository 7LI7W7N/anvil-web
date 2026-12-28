// File view of an edit: the whole file as it is now, the lines the edit wrote in focus and scrolled to. The file comes from
// GET /api/fs/read (the folders omp knows about); when the edit's new text is no longer in it, the diff is shown instead.
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CodeWindow } from "../../code/CodeWindow";
import { langOf } from "../../code/highlight";
import type { FileDiff } from "../../workspace/diff";
import { DiffView, type DiffChrome } from "../../workspace/DiffView";
import { locateEdit, rangesToFocus } from "./locate";
import { ToolEnvContext, type FileLoad } from "./shared";

const q = encodeURIComponent;
/** Files longer than this show a window of lines around the edit (the code window renders 2,000 rows at most). */
const WHOLE_MAX = 1500;
const AROUND = 300;

function fetchFile(cwd: string, path: string): Promise<FileLoad> {
  return fetch(`/api/fs/read?cwd=${q(cwd)}&path=${q(path)}`)
    .then(async (res): Promise<FileLoad> => (res.ok ? { kind: "text", text: await res.text() } : { kind: "error", status: res.status, message: await res.text() }))
    .catch((e: unknown): FileLoad => ({ kind: "error", status: 0, message: e instanceof Error ? e.message : String(e) }));
}

/** The file's text, read once per path (again when the transcript's change count moved on); undefined while loading. */
function useFileText(cwd: string, path: string): FileLoad | undefined {
  const env = useContext(ToolEnvContext);
  const key = `${cwd}\n${path}`;
  const [got, setGot] = useState<{ key: string; version: number; load: FileLoad }>();
  useEffect(() => {
    let cancelled = false;
    let entry = env.files.get(key);
    if (!entry || entry.version !== env.history.version) {
      entry = { version: env.history.version, load: fetchFile(cwd, path) };
      env.files.set(key, entry);
    }
    const { version } = entry;
    entry.load.then(load => {
      if (!cancelled) setGot({ key, version, load });
    });
    return () => {
      cancelled = true;
    };
  }, [env.files, env.history.version, key, cwd, path]);
  return got?.key === key && got.version === env.history.version ? got.load : undefined;
}

function problem(l: Extract<FileLoad, { kind: "error" }>): string {
  switch (l.status) {
    case 403:
      return "Anvil can only read files inside the session's folder, and this one is outside it.";
    case 404:
      return "This file is not there any more (moved or deleted).";
    case 413:
      return "The file is too large to show (limit 1 MB).";
    case 415:
      return "This is a binary file.";
    default:
      return l.message || "Could not read the file.";
  }
}

/** Scroll the code area of `root` so the first focused row sits near its top. */
function scrollToFocus(root: HTMLElement): void {
  const scroller = root.querySelector<HTMLElement>('[role="region"]');
  const row = root.querySelector<HTMLElement>(".code-row:not([data-dim])");
  if (!scroller || !row) return;
  scroller.scrollTop = Math.max(0, row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 48);
}

export function FileView({ cwd, path, file, chrome, status }: { cwd: string; path: string; file: FileDiff; chrome: DiffChrome; status: React.ReactNode }) {
  const load = useFileText(cwd, path);
  const ranges = load?.kind === "text" ? locateEdit(load.text.replace(/\r\n/g, "\n"), file.rows) : undefined;
  const root = useRef<HTMLDivElement>(null);
  const focus = ranges ? rangesToFocus(ranges) : undefined;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !focus) return undefined;
    scrollToFocus(el);
    const frame = requestAnimationFrame(() => scrollToFocus(el));
    return () => cancelAnimationFrame(frame);
  }, [focus, load]);

  if (load?.kind === "text" && !ranges) {
    return <DiffView files={[file]} chrome={chrome} note={<p className="t-meta px-3 py-2">The file has changed since this edit.</p>} />;
  }
  if (load?.kind === "text" && ranges) {
    const lines = load.text.replace(/\r\n/g, "\n").split("\n");
    if (lines.at(-1) === "") lines.pop();
    const first = ranges[0]!.start;
    const last = ranges.at(-1)!.end;
    const whole = lines.length <= WHOLE_MAX;
    const from = whole ? 1 : Math.max(1, first - AROUND);
    const to = whole ? lines.length : Math.min(lines.length, last + AROUND);
    return (
      <div ref={root}>
        <CodeWindow
          key="file"
          kind="file"
          title={path}
          code={lines.slice(from - 1, to).join("\n")}
          startLine={from}
          focus={focus}
          {...chrome}
          status={status}
          below={whole ? undefined : <p className="t-meta px-3 py-1.5">Lines {from}–{to} of {lines.length}</p>}
        />
      </div>
    );
  }
  return (
    <CodeWindow
      key="wait"
      kind="file"
      title={path}
      code=""
      lang={langOf(path)}
      {...chrome}
      status={status}
    >
      <p role={load ? "alert" : "status"} className={`px-3 py-2 font-mono text-xs ${load ? "text-warn" : "text-muted"}`}>
        {load?.kind === "error" ? problem(load) : "Loading the file…"}
      </p>
    </CodeWindow>
  );
}
