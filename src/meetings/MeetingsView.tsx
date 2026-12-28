import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Copy, Download, MessageSquare, Mic, Settings2, Square, Trash2 } from "lucide-react";
import SpringCheck from "../components/reactbits/SpringCheck/SpringCheck";
import { go } from "../lib/nav";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";
import { usePalette } from "../shell/colors";
import { meetingsApi } from "./api";
import { startFeed, useFeed } from "./feed";
import { clock, LANGUAGES, MODELS, type MeetingDetail, type MeetingSettings, type MeetingState, type Meta, type ModelInfo, type Segment } from "./types";
import { useNow } from "./useNow";

const fail = (title: string) => (e: unknown) => toast({ title, description: errText(e), tone: "error" });
const when = (iso: string) => new Date(iso).toLocaleString("sv-SE").slice(0, 16);
const mb = (n: number) => Math.round(n / 1e6);

const CHECK = { color: "#ffffff", fillColor: "var(--color-accent)", boxSize: 22, boxRadius: 0, fontSize: 14, strike: "none", doneOpacity: 1, className: "cursor-target" } as const;

function Lines({ segments, follow }: { segments: readonly Segment[]; follow?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = box.current;
    if (follow && el && stick.current) el.scrollTop = el.scrollHeight;
  }, [segments.length, follow]);
  return (
    <div
      ref={box}
      role="log"
      aria-live="polite"
      aria-label="Transcript"
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className={`flex flex-col gap-2 overflow-y-auto p-3 text-[15px] leading-[1.65] text-fg ${follow ? "max-h-[50dvh] min-h-32" : ""}`}
    >
      {segments.map((s, i) => (
        <p key={`${s.t}-${i}`} className="min-w-0 max-w-[80ch] break-words">
          <span className={`text-[13px] font-semibold ${s.speaker === "You" ? "text-accent-soft" : "text-ok"}`}>{s.speaker}</span>
          <span className="t-meta ml-1.5">[{clock(s.t)}]</span>
          {s.lang === "ur" ? <span className="badge ml-1.5">Urdu</span> : null}{" "}
          {/* Urdu is right-to-left: its own bidi block so it reads correctly inside the left-to-right line. */}
          {s.lang === "ur" ? (
            <bdi dir="rtl" lang="ur" className="text-[16px] text-fg">
              {s.text}
            </bdi>
          ) : (
            <span className="text-fg">{s.text}</span>
          )}
        </p>
      ))}
    </div>
  );
}

function modelLine(m: ModelInfo): string | null {
  switch (m.state) {
    case "downloading":
      return `Downloading speech model ${m.name}${m.total ? ` · ${Math.round((m.done / m.total) * 100)}% (${mb(m.done)} / ${mb(m.total)} MB)` : ""}`;
    case "loading":
      return `Loading speech model ${m.name}…`;
    case "installing":
      return "Installing NVIDIA CUDA libraries for the GPU…";
    case "ready":
      return `Speech model ${m.name} on ${m.device === "cuda" ? "GPU" : "CPU"}${m.loadSeconds ? ` · loaded in ${m.loadSeconds} s` : ""}`;
    case "error":
      return `Speech model failed: ${m.error}`;
    default:
      return null;
  }
}

function statusLabel(s: MeetingState | null, elapsed: string): { text: string; tone: "idle" | "listen" | "rec" } {
  if (!s) return { text: "Connecting…", tone: "idle" };
  if (s.recording) return { text: s.recording.stopping ? "Stopping…" : `Recording · ${elapsed}`, tone: "rec" };
  if (s.settings.detect && s.sidecar === "starting") return { text: "Starting recorder…", tone: "idle" };
  if (s.detecting) return { text: "Listening for meetings", tone: "listen" };
  if (s.locked && s.settings.detect) return { text: "Another Anvil server is listening", tone: "idle" };
  return { text: "Idle", tone: "idle" };
}

function SettingsPanel({ s }: { s: MeetingSettings }) {
  const { checkInk } = usePalette();
  const save = (patch: Partial<MeetingSettings>) => void meetingsApi.settings(patch).catch(fail("Could not save settings"));
  return (
    <section className="glass flex flex-col gap-4 p-4" aria-label="Meeting settings">
      <SpringCheck {...CHECK} checkColor={checkInk} label="Listen for meetings (microphone in use + Google Meet window)" checked={s.detect} onChange={(v) => save({ detect: v })} />
      <SpringCheck {...CHECK} checkColor={checkInk} label="Record Google Meet automatically" checked={s.autoRecord} onChange={(v) => save({ autoRecord: v })} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
        <label className="flex min-w-0 items-center gap-2 text-[13px] text-muted">
          Model
          <select className="field cursor-target min-w-0 flex-1 text-[16px] sm:text-sm pointer-coarse:h-11" value={s.model} onChange={(e) => save({ model: e.target.value })}>
            {MODELS.map((m) => (
              <option key={m} value={m}>
                {m === "auto" ? "auto (large-v3-turbo on GPU, small on CPU)" : m}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 items-center gap-2 text-[13px] text-muted">
          Language
          <select className="field cursor-target min-w-0 flex-1 text-[16px] sm:text-sm pointer-coarse:h-11" value={s.language} onChange={(e) => save({ language: e.target.value })}>
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}

function Row({ m, onDelete }: { m: Meta; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  const tone = m.status === "error" || m.status === "interrupted" ? "text-err" : m.status === "processing" || m.status === "recording" ? "text-warn" : "text-muted";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
      <button type="button" onClick={() => go({ kind: "meetings", id: m.id })} className="cursor-target min-w-0 flex-1 basis-48 text-left pointer-coarse:min-h-11">
        <span className="t-row block truncate" title={m.title}>{m.title}</span>
        <span className="t-meta block">
          {when(m.started)}{m.status === "recording" ? "" : ` · ${clock(m.duration)}`} · <span className={tone}>{m.status === "processing" ? "summarising…" : m.status}</span>
        </span>
      </button>
      {m.sessionFile ? (
        <button type="button" className="ghost cursor-target flex h-8 items-center gap-1.5 px-2.5 pointer-coarse:h-11" onClick={() => go({ kind: "file", path: m.sessionFile as string, cwd: m.dir })}>
          <MessageSquare size={13} aria-hidden="true" /> Open chat
        </button>
      ) : null}
      {sure ? (
        <span className="flex items-center gap-1">
          <button type="button" className="ghost cursor-target h-8 px-2.5 text-err pointer-coarse:h-11" onClick={onDelete}>
            Delete
          </button>
          <button type="button" className="ghost cursor-target h-8 px-2.5 pointer-coarse:h-11" onClick={() => setSure(false)}>
            Keep
          </button>
        </span>
      ) : (
        <button type="button" aria-label={`Delete ${m.title}`} className="ghost cursor-target grid size-8 place-items-center pointer-coarse:size-11" onClick={() => setSure(true)} disabled={m.status === "recording"}>
          <Trash2 size={14} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

function Overview() {
  const { state, connected, live, revision } = useFeed();
  const rec = state?.recording ?? null;
  const now = useNow(rec !== null);
  const [list, setList] = useState<Meta[] | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const recId = rec?.id;

  useEffect(() => {
    void meetingsApi.list().then(setList).catch(fail("Could not load meetings"));
  }, [revision, recId]);

  const st = statusLabel(state, rec ? clock((now - rec.started) / 1000) : "");
  const model = state ? modelLine(state.model) : null;
  const run = (f: () => Promise<unknown>, title: string) => {
    setBusy(true);
    void f().catch(fail(title)).finally(() => setBusy(false));
  };

  return (
    <div className="mx-auto flex w-full max-w-[900px] min-w-0 flex-col gap-4 px-4 pt-6 pb-24 min-[968px]:max-w-[964px] min-[968px]:px-8 min-[3000px]:max-w-[1800px]">
      <section className="glass flex flex-wrap items-center gap-3 p-4">
        <Mic size={18} aria-hidden="true" className={st.tone === "rec" ? "text-err" : "text-accent-soft"} />
        <div className="min-w-0 flex-1 basis-32">
          <h1 className="t-title">Meetings</h1>
          <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
            {st.tone === "rec" ? <span aria-hidden="true" className="size-2 bg-err motion-safe:animate-pulse" /> : null}
            {st.text}
            {connected ? null : <span className="text-warn">· reconnecting…</span>}
          </p>
        </div>
        {rec ? (
          <button type="button" className="cta cursor-target flex h-9 items-center gap-2 px-4 pointer-coarse:h-11" disabled={busy || rec.stopping} onClick={() => run(meetingsApi.stop, "Could not stop")}>
            <Square size={12} fill="currentColor" aria-hidden="true" /> Stop
          </button>
        ) : (
          <button type="button" className="cta cursor-target flex h-9 items-center gap-2 px-4 pointer-coarse:h-11" disabled={busy || !state} onClick={() => run(() => meetingsApi.start(), "Could not start recording")}>
            <Mic size={14} aria-hidden="true" /> Start recording
          </button>
        )}
        <button type="button" aria-label="Meeting settings" aria-expanded={showSettings} className="ghost cursor-target grid size-9 place-items-center pointer-coarse:size-11" onClick={() => setShowSettings((v) => !v)}>
          <Settings2 size={16} aria-hidden="true" />
        </button>
        {model ? <p className="t-meta basis-full">{model}</p> : null}
        {state && state.model.state === "downloading" && state.model.total ? (
          <progress className="h-1 w-full basis-full accent-accent" max={state.model.total} value={state.model.done} aria-label="Model download" />
        ) : null}
      </section>

      {showSettings && state ? <SettingsPanel s={state.settings} /> : null}

      {rec ? (
        <section className="glass" aria-label="Live transcript">
          <h2 className="eyebrow border-b border-line px-3 py-2">Live transcript</h2>
          {live.length ? <Lines segments={live} follow /> : <p className="p-3 text-[13px] text-muted">Listening… text appears about 20 seconds after people start talking. “You” is your microphone, “Others” is everything your speakers play.</p>}
        </section>
      ) : null}

      <section aria-label="Past meetings">
        <h2 className="eyebrow mb-2">Past meetings</h2>
        {list === null ? (
          <p className="text-[13px] text-muted">Loading…</p>
        ) : list.length === 0 ? (
          <p className="glass p-4 text-[13px] text-muted">No meetings yet. Join a Google Meet with this app open and it records on its own, or press Start recording.</p>
        ) : (
          <ul className="glass divide-y divide-line min-[3000px]:grid min-[3000px]:grid-cols-2 min-[3000px]:divide-y-0 min-[3000px]:[&>li]:border-b min-[3000px]:[&>li]:border-line min-[3000px]:[&>li:nth-child(even)]:border-l">
            {list.map((m) => (
              <Row key={m.id} m={m} onDelete={() => void meetingsApi.remove(m.id).then(setList).catch(fail("Could not delete"))} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function download(name: string, text: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function Detail({ id }: { id: string }) {
  const { revision, state, live } = useFeed();
  const [d, setD] = useState<MeetingDetail | null>(null);
  const [err, setErr] = useState("");
  const recording = state?.recording?.id === id;

  useEffect(() => {
    setErr("");
    void meetingsApi.get(id).then(setD).catch((e: unknown) => setErr(errText(e)));
  }, [id, revision]);

  const back = (
    <button type="button" className="ghost cursor-target flex h-8 w-fit items-center gap-1.5 px-2.5 pointer-coarse:h-11" onClick={() => go({ kind: "meetings" })}>
      <ArrowLeft size={14} aria-hidden="true" /> Meetings
    </button>
  );
  if (err) return <Frame>{back}<p role="alert" className="text-[13px] text-err">{err}</p></Frame>;
  if (!d) return <Frame>{back}<p className="text-[13px] text-muted">Loading…</p></Frame>;
  const { meta } = d;
  const segments = recording ? live : d.segments;
  const file = `${meta.title.replace(/[^\w.-]+/g, "-")}.md`;
  return (
    <Frame>
      {back}
      <header className="glass flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="t-title line-clamp-2 break-words" title={meta.title}>{meta.title}</h1>
          <p className="t-meta">
            {when(meta.started)} · {clock(meta.duration)} · {meta.status === "processing" ? "summarising…" : meta.status}
            {meta.error ? <span className="text-err"> · {meta.error}</span> : null}
          </p>
        </div>
        {meta.sessionFile ? (
          <button type="button" className="cta cursor-target flex h-9 items-center gap-2 px-4 pointer-coarse:h-11" onClick={() => go({ kind: "file", path: meta.sessionFile as string, cwd: meta.dir })}>
            <MessageSquare size={14} aria-hidden="true" /> Open chat
          </button>
        ) : null}
        <button
          type="button"
          className="ghost cursor-target flex h-9 items-center gap-1.5 px-3 pointer-coarse:h-11"
          onClick={() => void navigator.clipboard.writeText(d.transcript).then(() => toast({ title: "Transcript copied", tone: "success", duration: 2500 }), fail("Could not copy"))}
        >
          <Copy size={13} aria-hidden="true" /> Copy
        </button>
        <button type="button" className="ghost cursor-target flex h-9 items-center gap-1.5 px-3 pointer-coarse:h-11" onClick={() => download(file, d.transcript)}>
          <Download size={13} aria-hidden="true" /> Export .md
        </button>
      </header>
      <section className="glass" aria-label="Transcript">
        {segments.length ? <Lines segments={segments} follow={recording} /> : <p className="p-4 text-[13px] text-muted">No speech was captured.</p>}
      </section>
    </Frame>
  );
}

const Frame = ({ children }: { children: ReactNode }) => <div className="mx-auto flex w-full max-w-[900px] min-w-0 flex-col gap-4 px-4 pt-6 pb-24 min-[968px]:max-w-[964px] min-[968px]:px-8">{children}</div>;

export function MeetingsView({ id }: { id?: string }) {
  useEffect(startFeed, []);
  return id ? <Detail id={id} /> : <Overview />;
}
