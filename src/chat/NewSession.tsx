import { useRef, useState } from "react";
import { notify, openSession, sendCmd } from "../lib/live";
import type { ApprovalMode } from "../lib/protocol";
import { errText } from "../lib/util";
import { ApprovalPicker } from "./ApprovalPicker";
import { Composer, splitSelector, type SendOpts } from "./Composer";

/** `model`: start on this model (e.g. `llama.cpp/qwen3.8-27b`) unless the user picks a role in the composer. */
export function NewSessionComposer({ cwd, folderId, ephemeral, model, placeholder }: { cwd: string; folderId?: string; ephemeral?: boolean; model?: string; placeholder?: string }) {
  const starting = useRef(false);
  const effort = useRef<string>(undefined);
  const [err, setErr] = useState("");
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>();

  const start = async (text: string, o: SendOpts) => {
    if (starting.current) return;
    starting.current = true;
    setErr("");
    let key: string | undefined;
    try {
      const sel = o.model ? splitSelector(o.model) : undefined;
      key = await openSession({ cwd, model: sel?.model ?? model, folderId, ephemeral, approvalMode });
      const level = sel?.thinking ?? effort.current;
      if (level) await sendCmd(key, { type: "set_thinking_level", level });
      await sendCmd(key, { type: "prompt", message: text, ...(o.images.length ? { images: o.images } : {}) });
    } catch (e) {
      if (key) notify(key, "error", errText(e));
      else setErr(errText(e));
    } finally {
      starting.current = false;
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Composer inline outlined cwd={cwd} ready thinkingLevel="medium" onSend={(t, o) => void start(t, o)} onEffort={l => (effort.current = l)} placeholder={placeholder ?? "Start a new session…  /commands  @files"} />
      <div className="flex max-w-xs flex-col gap-1">
        <span className="eyebrow">Approval</span>
        <ApprovalPicker value={approvalMode} onChange={setApprovalMode} size="sm" />
      </div>
      {err ? (
        <p role="alert" className="font-mono text-xs text-err">
          {err}
        </p>
      ) : null}
    </div>
  );
}
