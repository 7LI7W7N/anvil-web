// write / edit / ast_edit: one window for every change to a file. write: Content / Diff / Raw. edit and ast_edit: Diff / File / Raw
// (File shows the file as it is now, see fileview.tsx). A Play button morphs the old text into the new one. While the call streams, the
// new text grows. Other changes to the same file arrive as history tabs (props.tabs); the window keeps its state when one is chosen.
import { useContext, useEffect, useState } from "react";
import { CodeWindow } from "../../code/CodeWindow";
import { langOf } from "../../code/highlight";
import { str } from "../../lib/util";
import { toDiff, type FileDiff } from "../../workspace/diff";
import { DiffView, diffSides } from "../../workspace/DiffView";
import { FileView } from "./fileview";
import { RawWindow } from "./raw";
import { BTN_TEXT, Output, ToolEnvContext, isLive, pathOf, resultText, statusOf, useArgs, useChrome, type Mode, type ToolProps } from "./shared";

const PLAY_DELAY = 600;

/** One morph: the old text, then (after a beat) the new text. */
function Playback({ file, onClose }: { file: FileDiff; onClose(): void }) {
  const { before, after } = diffSides(file.rows);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDone(true), PLAY_DELAY);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="space-y-1">
      <CodeWindow kind="file" title={file.path ?? ""} code={done ? after : before} status={done ? "after" : "before"} />
      <button type="button" onClick={onClose} className={BTN_TEXT}>
        Back to diff
      </button>
    </div>
  );
}

export function ChangeView(p: ToolProps) {
  const env = useContext(ToolEnvContext);
  const [playing, setPlaying] = useState<FileDiff | null>(null);
  const a = useArgs(p);
  const live = isLive(p);
  const write = p.name === "write";
  const error = p.status === "error";
  const content = str(a.content) ?? "";
  const argPath = pathOf(a);
  const canDiff = write && !live && !error && argPath !== "" && !argPath.includes("://") && content !== "";
  // write's all-green diff is cheap to skip: only derived when its view is open. Edits need theirs to know which views to offer.
  const wanted = (!write && !live) || canDiff;
  const files = wanted ? toDiff(p.name, p.args, { details: p.details, text: resultText(p), isError: error }) : undefined;
  const one = files?.length === 1 ? files[0] : undefined;
  const ids: Mode[] = write ? (canDiff ? ["content", "diff", "raw"] : ["content", "raw"]) : files ? (one?.path && env.cwd ? ["diff", "file", "raw"] : ["diff", "raw"]) : ["content", "raw"];
  const status = statusOf(p);
  const { mode, chrome } = useChrome(p, ids, status);

  if (mode === "raw") return <RawWindow p={p} chrome={chrome} />;
  if (files && mode === "diff") {
    if (playing) return <Playback file={playing} onClose={() => setPlaying(null)} />;
    return <DiffView key={p.callId} files={files} onPlay={setPlaying} chrome={chrome} />;
  }
  if (one && env.cwd && mode === "file") return <FileView key={p.callId} cwd={env.cwd} path={one.path ?? ""} file={one} chrome={chrome} status={status} />;

  // Content: what write carries, or, for an edit, the new text (or the patch input) as it is written.
  const hashline = str(a.new_text) === undefined && str(a.new_string) === undefined;
  const text = write ? content : (str(a.new_text) ?? str(a.new_string) ?? str(a.input) ?? str(a.replacement) ?? "");
  const path = argPath || (/^\[([^\]\n#]+)/.exec(text)?.[1] ?? "");
  const out = resultText(p);
  return (
    <CodeWindow
      kind="file"
      title={path}
      code={text}
      lang={!write && hashline ? "diff" : langOf(path)}
      live={live}
      {...chrome}
      below={out && (!write || error) ? <Output text={out} error={error} /> : undefined}
    />
  );
}
