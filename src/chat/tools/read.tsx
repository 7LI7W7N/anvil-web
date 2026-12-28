// read: a file window with the real line numbers (offset argument, path selector or the row prefixes of the result). When the
// result holds more lines than the range asked for, the range is focused and the rest dimmed.
import { CodeWindow } from "../../code/CodeWindow";
import { langOf } from "../../code/highlight";
import { RawWindow } from "./raw";
import { ErrText, isLive, num, pathOf, resultText, statusOf, useArgs, useChrome, type ToolProps } from "./shared";
import { parseRead, selector } from "./text";

export function ReadView(p: ToolProps) {
  const a = useArgs(p);
  const path = pathOf(a);
  const text = resultText(p);
  const error = p.status === "error";
  const { mode, chrome } = useChrome(p, ["content", "raw"], statusOf(p));
  if (mode === "raw") return <RawWindow p={p} chrome={chrome} />;
  if (error) return <CodeWindow kind="file" title={path} code="" {...chrome} below={text ? <ErrText text={text} /> : undefined} />;
  const { code, start, note } = parseRead(text);
  const sel = selector(path);
  const offset = num(a.offset);
  const limit = num(a.limit);
  const first = start ?? offset ?? sel.start ?? 1;
  // The range that was asked for, when the arguments name its end.
  const from = sel.start ?? offset ?? (limit !== undefined ? 1 : undefined);
  const to = sel.end ?? (limit !== undefined && from !== undefined ? from + limit - 1 : undefined);
  const lines = code === "" ? 0 : code.split("\n").length - (code.endsWith("\n") ? 1 : 0);
  const focus = from !== undefined && to !== undefined && !isLive(p) && lines > to - from + 1 ? `${from}-${to}` : undefined;
  return (
    <CodeWindow
      kind="file"
      title={path}
      code={code}
      lang={langOf(sel.file)}
      startLine={first}
      focus={focus}
      live={p.status === "running" && !isLive(p)}
      {...chrome}
      below={note ? <p className="t-meta px-3 py-1.5 break-all">{note}</p> : undefined}
    />
  );
}
