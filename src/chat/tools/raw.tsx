// Raw view of any tool call, in the window chrome: the arguments as JSON, the result text below. Pictures stay in ToolBody.
import { useState } from "react";
import { CodeWindow } from "../../code/CodeWindow";
import type { Part } from "../model";
import { isLive, type Chrome, type ToolProps } from "./shared";

const RESULT_LIMIT = 4000;

function pretty(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2) ?? "";
  } catch {
    return String(v);
  }
}

function PartsView({ parts }: { parts: readonly Part[] }) {
  const [all, setAll] = useState(false);
  const text = parts.map(p => (p.type === "text" ? p.text : "")).join("\n");
  const shown = all || text.length <= RESULT_LIMIT ? text : text.slice(0, RESULT_LIMIT);
  return (
    <div className="space-y-2">
      {text ? (
        <pre data-lenis-prevent tabIndex={0} className="max-h-96 max-w-full overflow-auto overscroll-contain bg-code-panel px-4 py-3 font-mono text-[13px] leading-[22px] break-words whitespace-pre-wrap">
          {shown}
        </pre>
      ) : null}
      {text.length > RESULT_LIMIT && !all ? (
        <button type="button" className="cursor-target px-3 py-1 font-mono text-xs text-accent-soft underline pointer-coarse:min-h-11" onClick={() => setAll(true)}>
          show more ({(text.length - RESULT_LIMIT).toLocaleString()} more chars)
        </button>
      ) : null}
    </div>
  );
}

export function RawWindow({ p, chrome }: { p: ToolProps; chrome: Chrome }) {
  const args = p.partialJson ?? pretty(p.args);
  return (
    <CodeWindow
      kind="code"
      title={p.name}
      lang="json"
      code={args === "{}" ? "" : args}
      live={isLive(p)}
      below={p.result && p.result.length ? <PartsView parts={p.result} /> : <p className="t-meta px-3 py-2">{p.status === "running" ? "running…" : "no output"}</p>}
      {...chrome}
    />
  );
}
