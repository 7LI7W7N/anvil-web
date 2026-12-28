// Code window: a tinted frame holding the title bar (mono dots, kind icon, path or command, language, line count, status,
// view switch, wrap, copy, expand), an optional tab strip, and the code on its own darker inset panel: a gutter with
// line numbers and syntax-coloured rows. Lines wrap by default (useCodeWrap). While `live` it follows the bottom, shows a
// caret and blurs appended text in; otherwise a changed `code` morphs token by token (src/code/morph.ts).
import { Check, Code, Copy, FileCode, Maximize2, Minimize2, Terminal, WrapText } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ICON, useCopy } from "../chat/MessageActions";
import { highlighter, langOf, type Lang, type Tok } from "./highlight";
import { MORPH_MAX_LINES, morphOK, pieces, playMorph, prefersReducedMotion, snapshot, stopMorph, type Snap } from "./morph";

export type TitleOption = { id: string; label: string; title?: string };

export type CodeWindowProps = {
  code: string;
  /** Default `langOf(title)`, or "bash" for kind "terminal", or "text". */
  lang?: Lang;
  /** File path or command, shown in the title bar (paths truncate from the left; the full text is the tooltip). */
  title?: string;
  /** Secondary title text after the title (for example "PowerShell · Temp"). */
  subtitle?: string;
  kind?: "file" | "terminal" | "code";
  /** Number of the first line (read offsets). Default 1. */
  startLine?: number;
  lineNumbers?: boolean;
  /** Streaming: follow the bottom unless the user scrolled up, caret at the end, appended text blurs in, no morph. */
  live?: boolean;
  /** Lines to emphasise, as displayed numbers ("2-4, 7" or [2, 3, 4, 7]); the others are dimmed. */
  focus?: number[] | string;
  /** Diff rows: a tinted row and a +/- marker in the gutter. */
  lineTone?: (line: number) => "add" | "del" | undefined;
  /** Height cap in px before the body scrolls; the expand button lifts it. Default 384. */
  maxHeight?: number;
  /** Animate a token morph when `code` changes outside live mode (tab switches included). Default true. */
  morph?: boolean;
  /** Title-bar switch between modes of the same content (Content / Diff / Raw). */
  views?: TitleOption[];
  view?: string;
  onView?: (id: string) => void;
  /** Tab strip under the title bar (one tab per file). */
  tabs?: TitleOption[];
  tab?: string;
  onTab?: (id: string) => void;
  /** Short status in the title bar ("done", "exit 23 · 3.25s"). */
  status?: ReactNode;
  /** Extra section inside the panel under the code (for example terminal output). */
  below?: ReactNode;
  /** Status row under the panel, for text too long for the title bar. */
  footer?: ReactNode;
  /** Extra title-bar buttons. */
  actions?: ReactNode;
  className?: string;
  /** Replaces the built-in body (title bar, copy, line count, below, footer stay); `code` is still what copy and the count use. */
  children?: ReactNode;
};

/** Rows rendered at most: the last LIMIT while live, the first LIMIT otherwise, until "Show all". */
const LIMIT = 2000;
/** More freshly appended characters than this are not faded in one by one (initial fill, large chunks). */
const FADE_MAX = 800;
const FADE_MS = 180;
/** Wrapped continuation lines keep the line's own indent, up to this many columns. */
const INDENT_MAX = 24;

const LABEL: Partial<Record<Lang, string>> = { ts: "TS", tsx: "TSX", js: "JS", json: "JSON", css: "CSS", html: "HTML", python: "Python", bash: "Bash", powershell: "PowerShell", markdown: "Markdown", yaml: "YAML", toml: "TOML", diff: "Diff", clike: "C-like" };
const KIND_ICON = { file: FileCode, terminal: Terminal, code: Code } as const;

// ── wrap preference ─────────────────────────────────────────────────────────────────────────────────────────────
const WRAP_KEY = "anvil.code.wrap";
const wrapSubs = new Set<() => void>();
let wrapMem = true;
const readWrap = () => {
  try {
    const v = localStorage.getItem(WRAP_KEY);
    if (v !== null) wrapMem = v !== "0";
  } catch {
    /* storage blocked: the in-memory value still shares the choice between windows */
  }
  return wrapMem;
};
function subscribeWrap(cb: () => void) {
  wrapSubs.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === WRAP_KEY || e.key === null) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    wrapSubs.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}
function setWrap(on: boolean) {
  wrapMem = on;
  try {
    localStorage.setItem(WRAP_KEY, on ? "1" : "0");
  } catch {
    /* see readWrap */
  }
  for (const cb of wrapSubs) cb();
}

/** Whether code windows wrap long lines. On by default; the choice is remembered and shared by every open window. */
export function useCodeWrap(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribeWrap, readWrap, () => true), setWrap];
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** Number of "\n" in `s` from index `from`. */
function newlines(s: string, from = 0): number {
  let n = 0;
  for (let i = s.indexOf("\n", from); i >= 0; i = s.indexOf("\n", i + 1)) n++;
  return n;
}

function parseFocus(focus: CodeWindowProps["focus"]): Set<number> | undefined {
  if (focus === undefined) return undefined;
  if (typeof focus !== "string") return new Set(focus);
  const set = new Set<number>();
  for (const part of focus.split(",")) {
    const [a, b = a] = part.split("-").map(s => parseInt(s, 10));
    if (a !== undefined && b !== undefined && !Number.isNaN(a) && !Number.isNaN(b)) for (let i = a; i <= b; i++) set.add(i);
  }
  return set;
}

/** Columns of leading whitespace on a row (a tab counts 4, as `tab-size` does), capped. */
function indentOf(row: Tok[]): number {
  let n = 0;
  for (const t of row)
    for (let i = 0; i < t.v.length; i++) {
      const ch = t.v[i];
      if (ch === " ") n++;
      else if (ch === "\t") n += 4;
      else return Math.min(n, INDENT_MAX);
    }
  return Math.min(n, INDENT_MAX);
}

/** What is on screen: the text, its line count, and where the latest append began (line index and column, -1 when it was not an append). */
type View = { text: string; lines: number; fromLine: number; fromCol: number };
const fresh = (text: string): View => ({ text, lines: newlines(text) + 1, fromLine: -1, fromCol: 0 });
function grow(v: View, text: string): View {
  const added = text.length - v.text.length;
  if (added <= 0 || added > FADE_MAX || !text.startsWith(v.text)) return fresh(text);
  return { text, lines: v.lines + newlines(text, v.text.length), fromLine: v.lines - 1, fromCol: v.text.length - v.text.lastIndexOf("\n") - 1 };
}

/** Incremental highlighter for `code`; a new one when the language changes. */
function useTokens(code: string, lang: Lang): Tok[][] {
  const [h, setH] = useState(() => ({ lang, hl: highlighter(lang) }));
  if (h.lang === lang) return h.hl.update(code);
  const next = { lang, hl: highlighter(lang) };
  setH(next);
  return next.hl.update(code);
}

// Rendered rows are cached by token-array identity: the highlighter hands back the same array for an unchanged line, so
// React sees the very same element and skips that row while a long file streams.
const coarse = new WeakMap<Tok[], ReactNode>();
const fine = new WeakMap<Tok[], ReactNode>();

const span = (k: string, v: string, key: string, extra?: { morph?: boolean; fresh?: boolean }) => (
  <span key={key} className={`syn-${k}`} data-m={extra?.morph ? k : undefined} data-new={extra?.fresh ? "" : undefined}>
    {v}
  </span>
);

/** The tokens of one row. `from` (a column) marks text appended since the last render. Morph mode splits tokens into words so each can move on its own. */
function rowNodes(row: Tok[], words: boolean, from = -1): ReactNode {
  const cache = words ? fine : coarse;
  if (from < 0) {
    const hit = cache.get(row);
    if (hit !== undefined) return hit;
  }
  const out: ReactNode[] = [];
  let at = 0;
  row.forEach((t, i) => {
    if (from >= 0 && at < from && at + t.v.length > from) {
      out.push(span(t.k, t.v.slice(0, from - at), `${i}a`), span(t.k, t.v.slice(from - at), `${i}b`, { fresh: true }));
    } else if (words) {
      pieces(t.v).forEach((p, j) => out.push(/^\s/.test(p) ? p : span(t.k, p, `${i}.${j}`, { morph: true })));
    } else if (t.k === "plain" && !(from >= 0 && at >= from)) {
      out.push(t.v);
    } else {
      out.push(span(t.k, t.v, String(i), { fresh: from >= 0 && at >= from }));
    }
    at += t.v.length;
  });
  if (from < 0) cache.set(row, out);
  return out;
}

type RowFlags = { wrap: boolean; words: boolean; lineNumbers: boolean; hasTone: boolean; caret: boolean; dim: boolean };
const rowCache = new WeakMap<Tok[], { sig: string; el: ReactNode }>();

/** One row. Reused as the identical element while the line, its number and its flags are unchanged, so React skips it. */
function rowElement(row: Tok[], i: number, no: number, tone: "add" | "del" | undefined, from: number, f: RowFlags): ReactNode {
  const sig = `${i}|${no}|${tone}|${f.wrap}|${f.words}|${f.lineNumbers}|${f.hasTone}|${f.caret}|${f.dim}`;
  const hit = from < 0 ? rowCache.get(row) : undefined;
  if (hit?.sig === sig) return hit.el;
  const gutter = f.lineNumbers || f.hasTone;
  // Wrapped: the first visual line starts at column 0 (negative text-indent) and continuations at the line's own indent.
  const hang = f.wrap ? ({ "--ind": `${indentOf(row)}ch` } as CSSProperties) : undefined;
  const el = (
    <div key={i} className={`code-row group/row flex min-h-[22px] bg-code-panel data-[dim]:opacity-40 ${gutter ? "" : "pl-4"}`} data-tone={tone} data-dim={f.dim ? "" : undefined}>
      {f.lineNumbers ? (
        <span
          aria-hidden
          className={`sticky left-0 z-[1] w-[calc(var(--digits)*1ch+1.5rem)] shrink-0 bg-inherit pr-3 pl-3 text-right tabular-nums select-none group-hover/row:text-muted ${f.caret ? "text-muted" : "text-code-gutter"}`}
        >
          {no}
        </span>
      ) : null}
      {f.hasTone ? (
        <span aria-hidden className={`w-4 shrink-0 text-center select-none ${tone === "add" ? "text-[var(--color-syn-add)]" : tone === "del" ? "text-[var(--color-syn-del)]" : ""}`}>
          {tone === "add" ? "+" : tone === "del" ? "-" : ""}
        </span>
      ) : null}
      <span
        style={hang}
        className={`min-w-0 flex-1 pr-4 ${f.wrap ? "pl-[var(--ind)] indent-[calc(var(--ind)*-1)] whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre"} ${f.words ? "[&_[data-m]]:inline-block [&_[data-m]]:indent-0" : ""}`}
      >
        {rowNodes(row, f.words, from)}
        {f.caret ? <span aria-hidden className="code-caret" /> : null}
      </span>
    </div>
  );
  if (from < 0) rowCache.set(row, { sig, el });
  return el;
}

// ── body ────────────────────────────────────────────────────────────────────────────────────────────────────────
type BodyProps = Pick<CodeWindowProps, "code" | "lang" | "startLine" | "lineNumbers" | "live" | "focus" | "lineTone" | "maxHeight"> & {
  morph?: boolean;
  wrap?: boolean;
  /** Lift the height cap. */
  expanded?: boolean;
  onOverflow?: (overflowing: boolean) => void;
};

function Body({ code, lang = "text", startLine = 1, lineNumbers = true, live = false, focus, lineTone, maxHeight = 384, morph = false, wrap = false, expanded = false, onOverflow }: BodyProps) {
  const [view, setView] = useState(() => fresh(code));
  const [all, setAll] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const before = useRef<Snap | null>(null);
  const frame = useRef(0);
  const latest = useRef(code);
  const wasLive = useRef(live);
  const stuck = useRef(true);

  // Live updates are throttled to one render per animation frame; other changes land at once, after a snapshot for the morph.
  useLayoutEffect(() => {
    latest.current = code;
    if (code === view.text) return;
    if (live) {
      wasLive.current = true;
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          setView(v => grow(v, latest.current));
        });
      return;
    }
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const c = content.current;
    const l = layer.current;
    if (morph && !wasLive.current && c && l && morphOK(view.text, code)) {
      before.current = snapshot(c);
      stopMorph(c, l);
    }
    wasLive.current = false;
    setView(fresh(code));
  }, [code, live]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const { text } = view;
  const trimmed = !live && text.endsWith("\n");
  const shown = trimmed ? text.slice(0, -1) : text;
  const n = view.lines - (trimmed ? 1 : 0);
  const capped = !all && n > LIMIT;
  const first = live && capped ? n - LIMIT : 0;
  const last = !live && capped ? LIMIT : n;
  let src = shown;
  if (!live && capped) {
    let cut = -1;
    for (let i = 0; i < LIMIT; i++) cut = shown.indexOf("\n", cut + 1);
    src = shown.slice(0, cut);
  }
  const toks = useTokens(src, lang);
  const words = morph && !live && n <= MORPH_MAX_LINES;
  const focusSet = parseFocus(focus);
  const digits = String(startLine + n - 1).length;
  const hasTone = lineTone !== undefined;

  // The right-edge fade shows only while the unwrapped rows have more to scroll to on the right.
  const syncFade = () => {
    const s = scroller.current;
    if (!s) return;
    if (!wrap && s.scrollWidth - s.scrollLeft - s.clientWidth > 1) s.dataset.fade = "";
    else delete s.dataset.fade;
  };

  // After each commit: play the morph, blur in appended text, follow the bottom.
  useLayoutEffect(() => {
    const c = content.current;
    const b = before.current;
    before.current = null;
    if (b && c && layer.current) playMorph(c, layer.current, b);
    if (live && c) {
      if (!prefersReducedMotion())
        for (const el of c.querySelectorAll<HTMLElement>("[data-new]"))
          el.animate([{ opacity: 0, filter: "blur(4px)" }, { opacity: 1, filter: "blur(0px)" }], { duration: FADE_MS, easing: "ease-out" });
      const s = scroller.current;
      if (s && stuck.current) s.scrollTop = s.scrollHeight;
    }
    syncFade();
  }, [view]);

  useLayoutEffect(() => {
    const s = scroller.current;
    const c = content.current;
    if (!s || !c) return undefined;
    const ro = new ResizeObserver(() => {
      onOverflow?.(s.scrollHeight > maxHeight + 1);
      syncFade();
    });
    ro.observe(c);
    ro.observe(s);
    syncFade();
    return () => ro.disconnect();
  }, [maxHeight, onOverflow, wrap]);

  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) {
    const no = startLine + i;
    const from = live && view.fromLine >= 0 && i >= view.fromLine ? (i === view.fromLine ? view.fromCol : 0) : -1;
    const flags = { wrap, words, lineNumbers, hasTone, caret: live && i === last - 1, dim: focusSet !== undefined && !focusSet.has(no) };
    rows.push(rowElement(toks[i] ?? [], i, no, lineTone?.(no), from, flags));
  }

  const more = capped ? (
    <button type="button" onClick={() => setAll(true)} className="cursor-target block w-full bg-code-panel px-4 py-1.5 text-left font-sans text-xs text-accent-soft underline hover:text-heading pointer-coarse:min-h-11">
      Show all {n} lines
    </button>
  ) : null;

  return (
    <div
      ref={scroller}
      data-lenis-prevent
      tabIndex={0}
      role="region"
      aria-label="Code"
      onScroll={e => {
        const s = e.currentTarget;
        stuck.current = s.scrollHeight - s.scrollTop - s.clientHeight < 24;
        syncFade();
      }}
      style={{ "--mh": `${maxHeight}px`, "--digits": digits } as CSSProperties}
      className={`code-scroll bg-code-panel font-mono overscroll-contain text-[13px] leading-[22px] [tab-size:4] ${wrap ? "overflow-x-hidden" : "overflow-x-auto"} overflow-y-auto ${expanded ? "" : "max-h-[var(--mh)]"}`}
    >
      {live ? more : null}
      <div ref={content} className={`relative pt-3 pb-4 text-fg ${wrap ? "w-full" : "w-max min-w-full"}`}>
        {rows}
        <div ref={layer} aria-hidden className="pointer-events-none absolute top-0 left-0" />
      </div>
      {live ? null : more}
    </div>
  );
}

/** Gutter and rows only, for stacking (a command above its output). Wraps per useCodeWrap. */
export function CodeBody(props: Pick<CodeWindowProps, "code" | "lang" | "startLine" | "lineNumbers" | "live" | "focus" | "lineTone" | "maxHeight">) {
  const [wrap] = useCodeWrap();
  return <Body {...props} wrap={wrap} />;
}

// ── title bar ───────────────────────────────────────────────────────────────────────────────────────────────────
const BTN = "cursor-target grid h-8 w-8 shrink-0 place-items-center text-muted outline-none hover:bg-white/[0.08] hover:text-fg focus-visible:bg-white/[0.08] pointer-coarse:h-11 pointer-coarse:w-11";

/** Segmented switch for the title bar (Content / Diff / Raw). */
export function TitleSwitch({ options, value, onChange, label }: { options: TitleOption[]; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="mr-1 flex shrink-0 items-center border border-[var(--shell-border)]">
      {options.map(o => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          title={o.title ?? o.label}
          onClick={() => onChange(o.id)}
          className={`cursor-target h-6 px-2 text-[11px] font-medium outline-none focus-visible:bg-white/[0.08] pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:px-3 ${o.id === value ? "bg-white/[0.08] text-fg" : "text-muted hover:text-fg"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function TabStrip({ tabs, tab, onTab }: { tabs: TitleOption[]; tab?: string; onTab?: (id: string) => void }) {
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    const at = tabs.findIndex(t => t.id === tab);
    const next = tabs[(at + dir + tabs.length) % tabs.length];
    if (!next) return;
    e.preventDefault();
    onTab?.(next.id);
    e.currentTarget.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next.id)}"]`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Files" onKeyDown={move} className="flex min-w-0 overflow-x-auto border-t border-[var(--shell-border)]">
      {tabs.map(t => (
        <button
          key={t.id}
          type="button"
          role="tab"
          data-tab={t.id}
          aria-selected={t.id === tab}
          tabIndex={t.id === tab ? 0 : -1}
          title={t.title ?? t.label}
          onClick={() => onTab?.(t.id)}
          className={`cursor-target relative h-8 max-w-[240px] shrink-0 truncate px-3 font-mono text-xs outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-accent-hover pointer-coarse:h-11 pointer-coarse:min-w-11 ${t.id === tab ? "text-fg after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-accent" : "text-muted hover:text-fg"}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ── window ──────────────────────────────────────────────────────────────────────────────────────────────────────
export function CodeWindow({ code, lang, title = "", subtitle, kind = "code", startLine, lineNumbers, live, focus, lineTone, maxHeight = 384, morph = true, views, view, onView, tabs, tab, onTab, status, below, footer, actions, className = "", children }: CodeWindowProps) {
  const language = lang ?? (kind === "terminal" ? "bash" : langOf(title));
  const [wrap, setWrapOn] = useCodeWrap();
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const [copied, copy] = useCopy();
  const KindIcon = KIND_ICON[kind];
  const count = newlines(code) + (code.endsWith("\n") && !live ? 0 : 1);
  const label = LABEL[language];
  return (
    <div role="group" aria-label={title || "Code"} className={`max-w-full min-w-0 border border-[var(--shell-border)] bg-code-frame ${className}`}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 pl-3 pointer-coarse:min-h-11">
        <span aria-hidden className="pix-s flex shrink-0 gap-[var(--gap)]">
          <i className="pix-cell bg-white/15" />
          <i className="pix-cell bg-white/15" />
          <i className="pix-cell bg-white/15" />
        </span>
        <KindIcon {...ICON} className="shrink-0 text-muted" />
        <span title={title} className={`min-w-[6rem] flex-1 basis-0 truncate font-mono text-xs text-fg ${kind === "file" ? "text-left [direction:rtl]" : ""}`}>
          <bdi>{title}</bdi>
        </span>
        {subtitle ? (
          <span title={subtitle} className="hidden max-w-[40%] min-w-0 shrink truncate font-mono text-xs text-faint sm:inline">
            {subtitle}
          </span>
        ) : null}
        {label ? <span className="hidden shrink-0 text-[10px] font-semibold tracking-wide text-faint uppercase sm:inline">{label}</span> : null}
        <span className="t-meta hidden shrink-0 sm:inline">{count === 1 ? "1 line" : `${count} lines`}</span>
        {status ? <span className="t-meta shrink-0">{status}</span> : null}
        <div className="ml-auto flex shrink-0 items-center">
          {views && view !== undefined && onView ? <TitleSwitch options={views} value={view} onChange={onView} label="View" /> : null}
          {actions}
          <button type="button" aria-pressed={wrap} aria-label="Wrap lines" title="Wrap lines" onClick={() => setWrapOn(!wrap)} className={`${BTN} ${wrap ? "bg-white/[0.08] text-fg" : ""}`}>
            <WrapText {...ICON} />
          </button>
          <button type="button" aria-label={copied ? "Copied" : "Copy code"} title={copied ? "Copied" : "Copy"} onClick={() => copy(code)} className={BTN}>
            {copied ? <Check {...ICON} /> : <Copy {...ICON} />}
          </button>
          {overflowing || expanded ? (
            <button type="button" aria-expanded={expanded} aria-label={expanded ? "Collapse" : "Expand"} title={expanded ? "Collapse" : "Expand"} onClick={() => setExpanded(x => !x)} className={BTN}>
              {expanded ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
            </button>
          ) : null}
        </div>
      </div>
      {tabs && tabs.length > 0 ? <TabStrip tabs={tabs} tab={tab} onTab={onTab} /> : null}
      <div className="px-1 pb-1">
        <div className="border border-[var(--shell-border)] bg-code-panel">
          {children ?? <Body code={code} lang={language} startLine={startLine} lineNumbers={lineNumbers} live={live} focus={focus} lineTone={lineTone} maxHeight={maxHeight} morph={morph} wrap={wrap} expanded={expanded} onOverflow={setOverflowing} />}
          {below ? <div className="border-t border-[var(--shell-border)]">{below}</div> : null}
        </div>
      </div>
      {footer ? <div className="t-meta px-3 pb-1.5">{footer}</div> : null}
    </div>
  );
}
