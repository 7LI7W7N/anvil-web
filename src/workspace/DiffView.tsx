// Diff in the code-window chrome: title bar, gutter with line numbers and +/- markers, syntax colours, unchanged runs folded.
import { Play } from "lucide-react";
import { useState, type ReactNode } from "react";
import { CodeWindow, useCodeWrap } from "../code/CodeWindow";
import { langOf, tokenize } from "../code/highlight";
import { ICON } from "../chat/MessageActions";
import type { Chrome } from "../chat/tools/shared";
import type { DiffRow, FileDiff } from "./diff";

/** Title-bar view switch and history tabs, for the first window of a DiffView; the status is the diff's own. */
export type DiffChrome = Omit<Chrome, "status">;

const LIMIT = 400; // rows rendered before "show more"
const KEEP = 3; // context rows kept next to a change when a long unchanged run folds

type Line = Extract<DiffRow, { text: string }>;
type Item = { row: DiffRow; at: number } | { fold: Line[]; id: number; at: number };

/** Fold unchanged runs longer than 2*KEEP+1 into "show N lines" items. `at` is the row index, which keys the tokens. */
function fold(rows: readonly DiffRow[]): Item[] {
  const out: Item[] = [];
  let id = 0;
  for (let i = 0; i < rows.length; ) {
    const row = rows[i]!;
    if (row.kind !== "ctx") {
      out.push({ row, at: i });
      i++;
      continue;
    }
    let j = i;
    while (rows[j]?.kind === "ctx") j++;
    const run = rows.slice(i, j) as Line[];
    const head = i === 0 ? 0 : KEEP;
    const tail = j === rows.length ? 0 : KEEP;
    if (run.length > head + tail + KEEP) {
      run.slice(0, head).forEach((r, k) => out.push({ row: r, at: i + k }));
      out.push({ fold: run.slice(head, run.length - tail), id: id++, at: i + head });
      run.slice(run.length - tail).forEach((r, k) => out.push({ row: r, at: j - tail + k }));
    } else run.forEach((r, k) => out.push({ row: r, at: i + k }));
    i = j;
  }
  return out;
}

/** The two sides of a diff as text: what was there before (context and removed rows) and after (context and added rows). */
export function diffSides(rows: readonly DiffRow[]): { before: string; after: string } {
  const before: string[] = [];
  const after: string[] = [];
  for (const r of rows) {
    if (r.kind === "gap") continue;
    if (r.kind !== "add") before.push(r.text);
    if (r.kind !== "del") after.push(r.text);
  }
  return { before: before.join("\n"), after: after.join("\n") };
}

const SIGN = { add: "+", del: "-", ctx: "" } as const;
const SIGN_TONE = { add: "text-[var(--color-syn-add)]", del: "text-[var(--color-syn-del)]", ctx: "" } as const;
const FOLD = "cursor-target sticky left-0 block w-full bg-code-panel px-4 py-1 text-left font-sans text-xs text-accent-soft underline hover:text-heading pointer-coarse:min-h-11";
const BTN = "cursor-target grid h-8 w-8 shrink-0 place-items-center text-muted outline-none hover:bg-white/[0.08] hover:text-fg focus-visible:bg-white/[0.08] pointer-coarse:h-11 pointer-coarse:w-11";

function Row({ row, toks, digits, wrap }: { row: DiffRow; toks?: { k: string; v: string }[]; digits: number; wrap: boolean }) {
  if (row.kind === "gap") return <div className="sticky left-0 flex min-h-[22px] px-4 text-faint italic">⋯ unchanged lines not shown</div>;
  return (
    <div className="code-row flex min-h-[22px] bg-code-panel" data-tone={row.kind === "ctx" ? undefined : row.kind}>
      <span aria-hidden style={{ width: `calc(${digits}ch + 1.5rem)` }} className="sticky left-0 z-[1] shrink-0 bg-inherit pr-3 pl-3 text-right text-code-gutter tabular-nums select-none">
        {row.n ?? ""}
      </span>
      <span className={`w-4 shrink-0 text-center select-none ${SIGN_TONE[row.kind]}`}>
        <span className="sr-only">{row.kind === "add" ? "added " : row.kind === "del" ? "removed " : ""}</span>
        <span aria-hidden>{SIGN[row.kind]}</span>
      </span>
      <span className={`min-w-0 flex-1 pr-4 pl-2 ${wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre"}`}>
        {toks && toks.length ? toks.map((t, i) => <span key={i} className={`syn-${t.k}`}>{t.v}</span>) : " "}
      </span>
    </div>
  );
}

function FileBlock({ file, onPlay, chrome, note }: { file: FileDiff; onPlay?: (file: FileDiff) => void; chrome?: DiffChrome; note?: ReactNode }) {
  const [wrap] = useCodeWrap();
  const [limit, setLimit] = useState(LIMIT);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const shown = file.rows.slice(0, limit);
  const items = fold(shown);
  const hidden = file.rows.length - limit;
  const path = file.path ?? "";
  const lang = langOf(file.move ?? path);
  const toks = tokenize(shown.map(r => (r.kind === "gap" ? "" : r.text)).join("\n"), lang);
  const digits = String(file.rows.reduce((m, r) => (r.kind !== "gap" && r.n !== undefined && r.n > m ? r.n : m), shown.length)).length;
  const { after } = diffSides(file.rows);
  return (
    <CodeWindow
      kind="file"
      title={file.move ? `${path} → ${file.move}` : path || "(unknown file)"}
      lang={lang}
      code={after}
      morph={false}
      {...chrome}
      below={note}
      status={
        <span className="inline-flex gap-x-2">
          {file.op ? <span>{file.op}</span> : null}
          {file.added ? <span className="text-ok">+{file.added}</span> : null}
          {file.removed ? <span className="text-err">−{file.removed}</span> : null}
        </span>
      }
      actions={
        onPlay && file.rows.length ? (
          <button type="button" aria-label="Play edit" title="Play edit" onClick={() => onPlay(file)} className={BTN}>
            <Play {...ICON} />
          </button>
        ) : null
      }
    >
      {file.rows.length ? (
        <div data-lenis-prevent tabIndex={0} role="region" aria-label={`Diff of ${path || "file"}`} className={`max-h-96 overscroll-contain bg-code-panel font-mono text-[13px] leading-[22px] [tab-size:4] ${wrap ? "overflow-x-hidden overflow-y-auto" : "overflow-auto"}`}>
          <div className={`pt-3 pb-4 text-fg ${wrap ? "w-full" : "w-max min-w-full"}`}>
            {items.map(it =>
              "fold" in it && !open.has(it.id) ? (
                <button key={`f${it.id}`} type="button" onClick={() => setOpen(s => new Set(s).add(it.id))} className={FOLD}>
                  show {it.fold.length} unchanged lines
                </button>
              ) : "fold" in it ? (
                it.fold.map((r, k) => <Row key={`f${it.id}-${k}`} row={r} toks={toks[it.at + k]} digits={digits} wrap={wrap} />)
              ) : (
                <Row key={it.at} row={it.row} toks={toks[it.at]} digits={digits} wrap={wrap} />
              ),
            )}
            {hidden > 0 ? (
              <button type="button" onClick={() => setLimit(l => l + LIMIT)} className={FOLD}>
                show more ({hidden.toLocaleString()} more lines)
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="px-4 py-2 font-mono text-xs text-muted">{file.move ? "renamed, no content change" : "no content change"}</p>
      )}
    </CodeWindow>
  );
}

/** `chrome` (view switch, history tabs) and `note` (a line under the code) go to the first window. */
export function DiffView({ files, onPlay, chrome, note }: { files: readonly FileDiff[]; onPlay?: (file: FileDiff) => void; chrome?: DiffChrome; note?: ReactNode }) {
  return (
    <div className="space-y-2">
      {files.map((f, i) => (
        <FileBlock key={`${f.path}:${i}`} file={f} onPlay={onPlay} chrome={i === 0 ? chrome : undefined} note={i === 0 ? note : undefined} />
      ))}
    </div>
  );
}
