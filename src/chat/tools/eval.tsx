// eval / python / js: the code argument in a code window, the output below.
import { CodeWindow } from "../../code/CodeWindow";
import type { Lang } from "../../code/highlight";
import { str } from "../../lib/util";
import { RawWindow } from "./raw";
import { Output, isLive, resultText, statusOf, useArgs, useChrome, type ToolProps } from "./shared";
import { cleanOutput, langOfName } from "./text";

export function EvalView(p: ToolProps) {
  const a = useArgs(p);
  const lang: Lang = langOfName(str(a.language)) ?? (p.name === "python" ? "python" : "js");
  const live = isLive(p);
  const running = p.status === "running" && !live;
  const { mode, chrome } = useChrome(p, ["content", "raw"], statusOf(p));
  if (mode === "raw") return <RawWindow p={p} chrome={chrome} />;
  const out = cleanOutput(resultText(p));
  return (
    <CodeWindow
      kind="code"
      title={str(a.title) ?? str(a.language) ?? p.name}
      lang={lang}
      code={str(a.code) ?? ""}
      live={live}
      {...chrome}
      below={out ? <Output text={out} live={running} error={p.status === "error"} /> : undefined}
    />
  );
}
