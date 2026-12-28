// Shared by server/meetings.ts and src/meetings/*.

export type Speaker = "You" | "Others";
/** `lang`: ISO code Whisper transcribed this line in ("ur" lines are verbatim Urdu in Urdu script). */
export type Segment = { t: number; speaker: Speaker; text: string; lang?: string };

/** Meeting language setting: "en+ur" picks English or Urdu per utterance (default); "auto" lets Whisper pick any language. */
export const LANGUAGES = [
  { value: "en+ur", label: "English + Urdu" },
  { value: "en", label: "English only" },
  { value: "ur", label: "Urdu only" },
  { value: "auto", label: "Any language (auto)" },
] as const;

export type MeetingStatus = "recording" | "processing" | "done" | "error" | "interrupted";

export type Meta = {
  id: string;
  title: string;
  /** ISO time the recording began. */
  started: string;
  /** Seconds. */
  duration: number;
  status: MeetingStatus;
  /** Summary chat: none = nothing to summarise. */
  summary?: "none" | "pending" | "done" | "error";
  sessionId?: string;
  sessionFile?: string;
  /** Absolute meeting folder; the chat's cwd. */
  dir: string;
  /** Process that held the microphone (chrome.exe), when detection started it. */
  app?: string;
  /** The calendar event that was running when the recording started: its title names the meeting, the rest feeds the summary. */
  event?: { title: string; attendees: string[]; description?: string };
  error?: string;
};

export type MeetingSettings = {
  detect: boolean;
  autoRecord: boolean;
  model: string;
  language: string;
  /** First-recording consent reminder already shown. */
  consented: boolean;
};

export const MODELS = ["auto", "tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"] as const;

export type ModelInfo = {
  state: "none" | "downloading" | "loading" | "installing" | "ready" | "error";
  name: string;
  device: string;
  done: number;
  total: number;
  error: string;
  loadSeconds: number;
};

export type MeetingState = {
  sidecar: "down" | "starting" | "up";
  detecting: boolean;
  /** Another Anvil server's recorder owns detection; manual recording still works. */
  locked: boolean;
  recording: { id: string; title: string; started: number; stopping: boolean } | null;
  model: ModelInfo;
  settings: MeetingSettings;
};

export type MeetingEvent =
  | { type: "state"; state: MeetingState }
  | { type: "started"; id: string; title: string }
  | { type: "segment"; id: string; segment: Segment }
  | { type: "detected"; kind: "maybe"; app: string; title?: string }
  | { type: "stopped"; id: string }
  | { type: "saved"; id: string; title: string; dir: string; sessionId?: string; sessionFile?: string; empty?: boolean }
  | { type: "error"; message: string };

export type MeetingDetail = { meta: Meta; segments: Segment[]; transcript: string };

export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function renderMd(meta: Pick<Meta, "title" | "started" | "duration">, segments: Segment[]): string {
  const head = `# ${meta.title}\n\n${new Date(meta.started).toLocaleString("sv-SE").slice(0, 16)} · ${clock(meta.duration)}\n\n`;
  return head + segments.map((s) => `**${s.speaker}** [${clock(s.t)}]${s.lang === "ur" ? " (Urdu)" : ""}: ${s.text}`).join("\n\n") + "\n";
}
