// grep / glob / find / search: the result text in a plain window titled by the query. Anything else: arguments as JSON, result below.
import { CodeWindow } from "../../code/CodeWindow";
import { str } from "../../lib/util";
import { RawWindow } from "./raw";
import { Output, isLive, resultText, statusOf, useArgs, useChrome, type ToolProps } from "./shared";

function pretty(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2) ?? "";
  } catch {
    return String(v);
  }
}

export function SearchView(p: ToolProps) {
  const a = useArgs(p);
  const title = str(a.pattern) ?? str(a.query) ?? str(a.glob) ?? str(a.path) ?? p.name;
  const text = resultText(p);
  const error = p.status === "error";
  const { mode, chrome } = useChrome(p, ["content", "raw"], statusOf(p));
  if (mode === "raw") return <RawWindow p={p} chrome={chrome} />;
  return (
    <CodeWindow
      kind="code"
      title={title}
      lang="text"
      lineNumbers={false}
      code={error ? "" : text}
      live={p.status === "running" && !isLive(p)}
      {...chrome}
      below={error && text ? <Output text={text} error /> : undefined}
    />
  );
}

export function GenericView(p: ToolProps) {
  const a = useArgs(p);
  const live = isLive(p);
  const args = live ? p.partialJson! : pretty(p.args);
  const empty = !live && Object.keys(a).length === 0;
  const out = resultText(p);
  const { mode, chrome } = useChrome(p, ["content", "raw"], statusOf(p));
  if (mode === "raw") return <RawWindow p={p} chrome={chrome} />;
  return (
    <CodeWindow
      kind="code"
      title={p.name}
      lang="json"
      code={empty ? "" : args}
      live={live}
      {...chrome}
      below={out ? <Output text={out} live={p.status === "running" && !live} error={p.status === "error"} /> : undefined}
    />
  );
}
