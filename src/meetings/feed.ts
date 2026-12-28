// App-wide live feed of /api/meetings/events: store for the views plus toasts for detected/started/stopped/saved/error.
import { useSyncExternalStore } from "react";
import { go } from "../lib/nav";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";
import { meetingsApi } from "./api";
import type { MeetingEvent, MeetingState, Segment } from "./types";

export type Feed = { state: MeetingState | null; connected: boolean; liveId: string | null; live: readonly Segment[]; revision: number };

let feed: Feed = { state: null, connected: false, liveId: null, live: [], revision: 0 };
let source: EventSource | undefined;
const subs = new Set<() => void>();

function set(patch: Partial<Feed>): void {
  feed = { ...feed, ...patch };
  for (const f of subs) f();
}

const fail = (e: unknown) => toast({ title: "Meeting error", description: errText(e), tone: "error" });

function onEvent(ev: MeetingEvent): void {
  switch (ev.type) {
    case "state": {
      const id = ev.state.recording?.id ?? null;
      set({ state: ev.state });
      if (id !== feed.liveId) {
        // new recording, or the page opened mid-meeting: rebuild the transcript so far
        set({ liveId: id, live: [] });
        if (id) void meetingsApi.get(id).then((d) => feed.liveId === id && set({ live: d.segments })).catch(() => undefined);
      }
      break;
    }
    case "started":
      set({ liveId: ev.id, live: [] });
      toast({ title: "Recording meeting", description: ev.title, tone: "info" });
      if (feed.state && !feed.state.settings.consented) {
        toast({ title: "Tell participants you are transcribing", description: "Everyone on the call should know it is being recorded and transcribed on this PC.", duration: 12000 });
        void meetingsApi.settings({ consented: true }).catch(() => undefined);
      }
      break;
    case "segment":
      if (ev.id === feed.liveId) set({ live: [...feed.live, ev.segment] });
      break;
    case "detected":
      toast({
        title: "Transcribe this call?",
        description: `${ev.title ?? ev.app} is using the microphone.`,
        action: { label: "Start", run: () => void meetingsApi.start({ app: ev.app, title: ev.title }).catch(fail) },
        duration: 20000,
      });
      break;
    case "stopped":
      set({ revision: feed.revision + 1 });
      toast({ title: "Meeting stopped", description: "Writing transcript and summary chat…", tone: "info" });
      break;
    case "saved":
      set({ revision: feed.revision + 1 });
      toast({
        title: ev.empty ? "Meeting ended, no speech captured" : "Meeting saved",
        description: ev.title,
        tone: ev.empty ? "info" : "success",
        action: ev.sessionFile ? { label: "Open chat", run: () => go({ kind: "file", path: ev.sessionFile as string, cwd: ev.dir }) } : { label: "Open meeting", run: () => go({ kind: "meetings", id: ev.id }) },
        duration: 12000,
      });
      break;
    case "error":
      toast({ title: "Meeting error", description: ev.message, tone: "error", duration: 10000 });
      break;
  }
}

/** Idempotent: opens the one EventSource (it reconnects by itself). */
export function startFeed(): void {
  if (source || typeof EventSource === "undefined") return;
  source = new EventSource("/api/meetings/events");
  source.onopen = () => set({ connected: true });
  source.onerror = () => set({ connected: false });
  source.onmessage = (m: MessageEvent<string>) => {
    try {
      onEvent(JSON.parse(m.data) as MeetingEvent);
    } catch {
      // malformed frame: ignore
    }
  };
}

export const useFeed = (): Feed =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => subs.delete(cb)),
    () => feed,
  );
