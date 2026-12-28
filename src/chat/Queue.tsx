// Messages typed while the agent works, as omp holds them (`queue_update` / `get_state.queuedMessages`).
import { ChevronsUp, X } from "lucide-react";
import { notify, sendCmd, type Queue } from "../lib/live";
import { errText, isRec } from "../lib/util";

const btn = "cursor-target grid h-6 w-6 shrink-0 place-items-center text-muted outline-none hover:text-fg focus-visible:text-fg disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

export function QueueChips({ sessionKey, queue }: { sessionKey: string; queue: Queue }) {
  const rows = [
    ...queue.steering.map((text, i) => ({ text, q: "steering" as const, sent: i < queue.liveSteered })),
    ...queue.followUp.map(text => ({ text, q: "followUp" as const, sent: false })),
  ];
  if (!rows.length) return null;
  const run = (p: Promise<unknown>, key: "promoted" | "removed") =>
    p.then(
      d => isRec(d) && d[key] === false && notify(sessionKey, "warning", "Already delivered"),
      (e: unknown) => notify(sessionKey, "error", errText(e)),
    );
  return (
    <ul aria-label="Queued messages" className="flex flex-col gap-1">
      {rows.map((r, i) => (
        <li key={`${r.q}:${i}:${r.text}`} className="flex items-center gap-2 border border-line bg-surface pl-2.5 text-sm text-fg">
          <span className="badge shrink-0">{r.q === "followUp" ? "after turn" : r.sent ? "steer · sent" : "steer"}</span>
          <span className="min-w-0 flex-1 truncate py-1" title={r.text}>
            {r.text}
          </span>
          {r.q === "followUp" ? (
            <button type="button" aria-label="Send as steer now" title="Send as steer now" className={btn} onClick={() => void run(sendCmd(sessionKey, { type: "promote_queued_message", message: r.text }), "promoted")}>
              <ChevronsUp size={13} strokeWidth={1.8} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Remove from queue"
            title={r.sent ? "Already sent into the running response" : "Remove from queue"}
            disabled={r.sent}
            className={btn}
            onClick={() => void run(sendCmd(sessionKey, { type: "remove_queued_message", message: r.text, queue: r.q }), "removed")}
          >
            <X size={13} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
