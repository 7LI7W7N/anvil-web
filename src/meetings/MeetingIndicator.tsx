import { useEffect } from "react";
import { Square } from "lucide-react";
import { go } from "../lib/nav";
import { toast } from "../lib/toast";
import { meetingsApi } from "./api";
import { startFeed, useFeed } from "./feed";
import { clock } from "./types";
import { useNow } from "./useNow";

/** Header pill: hidden while idle; recording dot + elapsed + Stop while a meeting is being recorded. Mounting it starts the app-wide event feed. */
export function MeetingIndicator() {
  useEffect(startFeed, []);
  const rec = useFeed().state?.recording;
  const now = useNow(rec !== undefined && rec !== null);
  if (!rec) return null;
  const elapsed = clock((now - rec.started) / 1000);
  return (
    <div role="group" aria-label="Meeting recording" className="glass flex h-9 items-center pointer-coarse:h-11">
      <button
        type="button"
        onClick={() => go({ kind: "meetings" })}
        aria-label={`Recording meeting, ${elapsed} elapsed. Open meetings`}
        className="cursor-target flex h-full items-center gap-2 px-3 text-[13px] text-fg"
      >
        <span aria-hidden="true" className="size-2 bg-err motion-safe:animate-pulse" />
        <span className="font-mono tabular-nums">{elapsed}</span>
      </button>
      <button
        type="button"
        disabled={rec.stopping}
        onClick={() => void meetingsApi.stop().catch((e: unknown) => toast({ title: "Could not stop the meeting", description: e instanceof Error ? e.message : String(e), tone: "error" }))}
        aria-label="Stop recording"
        className="ghost cursor-target flex h-full items-center gap-1.5 px-3 disabled:opacity-50"
      >
        <Square size={11} fill="currentColor" aria-hidden="true" />
        {rec.stopping ? "Stopping…" : "Stop"}
      </button>
    </div>
  );
}
