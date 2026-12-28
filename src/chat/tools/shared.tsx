// Pieces shared by the tool renderers: props, view switch and status for the window chrome, streaming argument fields, plain output body.
import { createContext, useRef, useState, type ReactNode } from "react";
import type { CallChipStatus } from "../../components/reactbits/CallChip/CallChip";
import { CodeBody, type CodeWindowProps, type TitleOption } from "../../code/CodeWindow";
import { partialReader, type PartialFields } from "../../code/partialJson";
import { isRec, str } from "../../lib/util";
import { textOf, type Part } from "../model";
import { NO_HISTORY, type ChangeHistory } from "./history";

/** History tabs of a window: one per change to the file (set by ToolBody when the file has 2+). */
export type ToolTabs = { options: TitleOption[]; value: string; onChange(id: string): void };

export type ToolProps = {
  name: string;
  args: unknown;
  /** Id of the tool call; with the history it finds the other changes to the same file. */
  callId?: string;
  /** Accumulating raw JSON of the arguments while the model is still writing the call. */
  partialJson?: string;
  status: CallChipStatus;
  /** Output so far while running, the final result afterwards. */
  result?: readonly Part[];
  /** Trimmed edit-result details from the toolResult message (see workspace/diff). */
  details?: unknown;
  /** Known exit code (the `!cmd` rows). */
  exitCode?: number;
  tabs?: ToolTabs;
};

export const resultText = (p: ToolProps): string => (p.result ? textOf(p.result) : "");
export const isLive = (p: ToolProps): boolean => p.partialJson !== undefined;
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

type Fields = Record<string, unknown>;
type Reader = { r: { push(chunk: string): PartialFields }; len: number; f: Fields };

/** Fields of the tool arguments: read incrementally from the partial JSON while the call is live (one reader per call, fed only the new suffix), else the final args. */
export function useArgs(p: ToolProps): Fields {
  const ref = useRef<Reader | null>(null);
  const json = p.partialJson;
  if (json === undefined) return isRec(p.args) ? p.args : {};
  let s = ref.current;
  if (!s || json.length < s.len) s = ref.current = { r: partialReader(), len: 0, f: {} };
  if (json.length > s.len) {
    s.f = s.r.push(json.slice(s.len));
    s.len = json.length;
  }
  return s.f;
}

export const pathOf = (a: Fields): string => str(a.path) ?? str(a.file_path) ?? "";

/** Title-bar status: the call state, plus optional detail ("exit 23", "3.25s"), joined with " · ". Errors take the err colour. */
export function statusOf(p: ToolProps, ...detail: (string | undefined)[]): ReactNode {
  const live = isLive(p);
  const state = live ? "writing…" : p.status === "running" ? "running…" : p.status === "error" ? "failed" : "done";
  const text = [state, ...detail.filter(Boolean)].join(" · ");
  return p.status === "error" && !live ? <span className="text-err">{text}</span> : text;
}

export type Mode = "content" | "diff" | "file" | "raw";
const MODES: Record<Mode, TitleOption> = {
  content: { id: "content", label: "Content" },
  diff: { id: "diff", label: "Diff" },
  file: { id: "file", label: "File" },
  raw: { id: "raw", label: "Raw" },
};

/** What a tool window passes to CodeWindow for the view switch, the history tabs and the status. */
export type Chrome = Pick<CodeWindowProps, "views" | "view" | "onView" | "tabs" | "tab" | "onTab" | "status">;

/** The view switch for a window offering `ids` (the first is the default; a choice that is no longer on offer falls back to it) plus the history tabs and status. */
export function useChrome(p: ToolProps, ids: readonly Mode[], status: ReactNode): { mode: Mode; chrome: Chrome } {
  const [want, setWant] = useState<string>();
  const mode = ids.find(id => id === want) ?? ids[0] ?? "content";
  const chrome: Chrome = {
    views: ids.map(id => MODES[id]),
    view: mode,
    onView: setWant,
    tabs: p.tabs?.options,
    tab: p.tabs?.value,
    onTab: p.tabs?.onChange,
    status,
  };
  return { mode, chrome };
}

/** Environment the transcript gives its tool windows. */
export type ToolEnv = {
  /** Folder of the session, when known. */
  cwd?: string;
  history: ChangeHistory;
  /** File reads of the File view, per path, for the transcript's life. */
  files: Map<string, { version: number; load: Promise<FileLoad> }>;
};
export type FileLoad = { kind: "text"; text: string } | { kind: "error"; status: number; message: string };
export const ToolEnvContext = createContext<ToolEnv>({ history: NO_HISTORY, files: new Map() });

/** Error text in the err colour; lives under a window's code. */
export function ErrText({ text }: { text: string }) {
  return (
    <pre data-lenis-prevent tabIndex={0} className="max-h-60 max-w-full overflow-auto overscroll-contain bg-code-panel px-4 py-3 font-mono text-[13px] leading-[22px] break-words whitespace-pre-wrap text-err">
      {text}
    </pre>
  );
}

/** Output under a window: plain code body, or error text. Nothing when empty. */
export function Output({ text, live, error }: { text: string; live?: boolean; error?: boolean }) {
  if (!text) return null;
  return error ? <ErrText text={text} /> : <CodeBody code={text} lang="text" lineNumbers={false} live={live} maxHeight={288} />;
}

/** Pictures in a result (the text goes in the window). */
export function Images({ parts }: { parts?: readonly Part[] }) {
  const imgs = parts?.filter((p): p is Extract<Part, { type: "image" }> => p.type === "image" && /^image\/(png|jpe?g|gif|webp)$/.test(p.mimeType));
  if (!imgs?.length) return null;
  return (
    <div className="space-y-2">
      {imgs.map((p, i) => (
        <img key={i} alt="" src={`data:${p.mimeType};base64,${p.data}`} className="max-h-64 max-w-full border border-line" />
      ))}
    </div>
  );
}

export const BTN_TEXT = "cursor-target inline-flex h-8 items-center px-3 font-sans text-xs text-accent-soft underline outline-offset-2 hover:text-heading focus-visible:outline-2 focus-visible:outline-accent-hover pointer-coarse:min-h-11 pointer-coarse:min-w-11";
