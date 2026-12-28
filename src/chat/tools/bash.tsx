// bash: terminal window titled by shell and folder. The full command in the body (prompt marker in the gutter), the output
// streaming below, exit code and time in the title bar.
import { useContext } from "react";
import { CodeBody, CodeWindow } from "../../code/CodeWindow";
import { str } from "../../lib/util";
import { RawWindow } from "./raw";
import { Output, ToolEnvContext, isLive, resultText, statusOf, useArgs, useChrome, type ToolProps } from "./shared";
import { folderOf, parseBash, shellOf } from "./text";

export function BashView(p: ToolProps) {
  const a = useArgs(p);
  const env = useContext(ToolEnvContext);
  const command = str(a.command) ?? "";
  const live = isLive(p);
  const running = p.status === "running" && !live;
  const { output, exit, seconds } = parseBash(resultText(p));
  const code = p.exitCode ?? exit ?? (p.status === "done" ? 0 : undefined);
  const finished = code !== undefined && !running && !live;
  const took = seconds === undefined ? undefined : `${seconds}s`;
  const detail = [finished ? `exit ${code}` : undefined, took].filter(Boolean).join(" · ");
  const failed = p.status === "error" || (finished && code !== 0);
  const status = finished ? (failed ? <span className="text-err">{detail}</span> : detail) : statusOf(p, took);
  const { mode, chrome } = useChrome(p, ["content", "raw"], status);
  if (mode === "raw") return <RawWindow p={p} chrome={chrome} />;
  const folder = folderOf(str(a.cwd) ?? env.cwd);
  const shell = shellOf(command);
  return (
    <CodeWindow
      kind="terminal"
      title={folder ? `${shell} · ${folder}` : shell}
      code={command}
      lang="bash"
      lineNumbers={false}
      live={live}
      {...chrome}
      below={output ? <Output text={output} live={running} error={p.status === "error" && (code === undefined || code === 0)} /> : undefined}
    >
      <div className="flex">
        <span aria-hidden className="w-8 shrink-0 pt-3 pl-4 font-mono text-[13px] leading-[22px] text-code-gutter select-none">
          $
        </span>
        <div className="min-w-0 flex-1">
          <CodeBody code={command} lang="bash" lineNumbers={false} live={live} maxHeight={320} />
        </div>
      </div>
    </CodeWindow>
  );
}
