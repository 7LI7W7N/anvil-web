// Pomodoro engine. Module-level so the timer keeps running (and chimes) while the Home card is unmounted.
// The phase end is stored as a timestamp, so a reload or a throttled background tab never loses time.
import { useSyncExternalStore } from "react";

export type Phase = "focus" | "short" | "long";
/** Minutes per phase, and how many focus rounds come before a long break. */
export type PomodoroSettings = { focus: number; short: number; long: number; every: number };
export type PomodoroState = {
  phase: Phase;
  running: boolean;
  /** Epoch ms the running phase ends; 0 while paused. */
  endsAt: number;
  /** ms left while paused (the full phase length before it starts). */
  left: number;
  /** Focus rounds finished since the last long break. */
  streak: number;
  /** Local date (YYYY-MM-DD) `today` counts. */
  day: string;
  /** Focus rounds finished today. */
  today: number;
};
export type Snapshot = { state: PomodoroState; settings: PomodoroSettings };

const DEFAULT_SETTINGS: PomodoroSettings = { focus: 25, short: 5, long: 15, every: 4 };
export const LIMITS: Record<keyof PomodoroSettings, readonly [number, number]> = { focus: [1, 180], short: [1, 60], long: [1, 120], every: [2, 12] };
export const PHASE_LABEL: Record<Phase, string> = { focus: "Focus", short: "Short break", long: "Long break" };

const STATE_KEY = "anvil.pomodoro";
const SETTINGS_KEY = "anvil.pomodoro.settings";
const ASKED_KEY = "anvil.pomodoro.asked";
/** A phase that ended this long ago (tab asleep, page closed) is moved on silently instead of chiming late. */
const STALE_MS = 30_000;
const TITLE_PREFIX = /^\d+:\d\d · /;

const dayKey = () => new Date().toLocaleDateString("en-CA");
const phaseMs = (p: Phase, s: PomodoroSettings) => s[p] * 60_000;
const clamp = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback);

const read = (key: string): Record<string, unknown> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

function loadSettings(): PomodoroSettings {
  const r = read(SETTINGS_KEY);
  return {
    focus: clamp(r.focus, LIMITS.focus, DEFAULT_SETTINGS.focus),
    short: clamp(r.short, LIMITS.short, DEFAULT_SETTINGS.short),
    long: clamp(r.long, LIMITS.long, DEFAULT_SETTINGS.long),
    every: clamp(r.every, LIMITS.every, DEFAULT_SETTINGS.every),
  };
}

function loadState(settings: PomodoroSettings): PomodoroState {
  const r = read(STATE_KEY);
  const phase: Phase = r.phase === "short" || r.phase === "long" ? r.phase : "focus";
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
  const day = dayKey();
  const running = r.running === true && num(r.endsAt, 0) > 0;
  return {
    phase,
    running,
    endsAt: running ? num(r.endsAt, 0) : 0,
    left: Math.min(num(r.left, phaseMs(phase, settings)), phaseMs(phase, settings)) || phaseMs(phase, settings),
    streak: Math.min(Math.floor(num(r.streak, 0)), settings.every - 1),
    day,
    today: r.day === day ? Math.floor(num(r.today, 0)) : 0,
  };
}

const initialSettings = loadSettings();
let snap: Snapshot = { settings: initialSettings, state: loadState(initialSettings) };
const subs = new Set<() => void>();

// ── Alerts ─────────────────────────────────────────────────────────────────────────────────────────────────────────

let audio: AudioContext | undefined;
/** Browsers only allow audio after a gesture: Start (or the first tap after a reload) opens the context. */
function unlockAudio() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {}
}

/** Two soft sine notes: rising when focus ends, falling when a break ends. */
function chime(rising: boolean) {
  const ctx = audio;
  if (!ctx || ctx.state !== "running") return;
  const t0 = ctx.currentTime;
  const notes = rising ? [659.25, 880] : [880, 659.25];
  notes.forEach((hz, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = t0 + i * 0.22;
    osc.type = "sine";
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.14, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 1.15);
  });
}

function notify(ended: Phase, next: Phase, settings: PomodoroSettings) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const n = new Notification(ended === "focus" ? "Focus round done" : "Break over", {
      body: `Up next: ${PHASE_LABEL[next]}, ${settings[next]} min. Press Start when ready.`,
      tag: "anvil-pomodoro",
      silent: true,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Android Chrome only allows notifications through a service worker
  }
}

/** First Start only: asking on page load would be refused or ignored. */
function askNotifications() {
  if (typeof Notification === "undefined" || Notification.permission !== "default") return;
  try {
    if (localStorage.getItem(ASKED_KEY)) return;
    localStorage.setItem(ASKED_KEY, "1");
  } catch {}
  void Notification.requestPermission();
}

// ── Engine ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const clock = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

function paintTitle() {
  if (typeof document === "undefined") return;
  const base = document.title.replace(TITLE_PREFIX, "");
  const next = snap.state.running ? `${clock(snap.state.endsAt - Date.now())} · ${base}` : base;
  if (document.title !== next) document.title = next;
}

let interval: number | undefined;
let timeout: number | undefined;

function schedule() {
  clearInterval(interval);
  clearTimeout(timeout);
  interval = timeout = undefined;
  if (snap.state.running) {
    interval = window.setInterval(tick, 1000);
    timeout = window.setTimeout(tick, Math.max(0, snap.state.endsAt - Date.now()) + 20);
  }
}

function commit(state: PomodoroState, settings = snap.settings) {
  snap = { state, settings };
  write(STATE_KEY, state);
  write(SETTINGS_KEY, settings);
  schedule();
  paintTitle();
  for (const f of subs) f();
}

/** New local day: yesterday's rounds no longer count. */
const rolled = (s: PomodoroState): PomodoroState => (s.day === dayKey() ? s : { ...s, day: dayKey(), today: 0 });

function finish(late: number) {
  const { state: s, settings } = snap;
  const was = rolled(s);
  const streak = was.phase === "focus" ? was.streak + 1 : was.phase === "long" ? 0 : was.streak;
  const next: Phase = was.phase !== "focus" ? "focus" : streak >= settings.every ? "long" : "short";
  commit({ ...was, phase: next, running: false, endsAt: 0, left: phaseMs(next, settings), streak, today: was.today + (was.phase === "focus" ? 1 : 0) });
  if (late < STALE_MS) {
    chime(was.phase === "focus");
    notify(was.phase, next, settings);
  }
}

function tick() {
  const { running, endsAt } = snap.state;
  if (!running) return;
  const late = Date.now() - endsAt;
  if (late >= 0) finish(late);
  else paintTitle();
}

export const pomodoro = {
  start() {
    const s = rolled(snap.state);
    if (s.running) return;
    unlockAudio();
    askNotifications();
    commit({ ...s, running: true, endsAt: Date.now() + s.left });
  },
  pause() {
    const s = snap.state;
    if (!s.running) return;
    const left = s.endsAt - Date.now();
    if (left <= 0) return finish(0);
    commit({ ...s, running: false, endsAt: 0, left });
  },
  /** Back to the full length of the current phase, paused. */
  reset() {
    const s = snap.state;
    commit({ ...s, running: false, endsAt: 0, left: phaseMs(s.phase, snap.settings) });
  },
  /** Jump to the next phase without crediting a skipped focus round. */
  skip() {
    const s = rolled(snap.state);
    const next: Phase = s.phase === "focus" ? "short" : "focus";
    commit({ ...s, phase: next, running: false, endsAt: 0, left: phaseMs(next, snap.settings), streak: s.phase === "long" ? 0 : s.streak });
  },
  /** Pick a phase by hand; stops the timer. */
  select(phase: Phase) {
    const s = snap.state;
    if (s.phase === phase) return;
    commit({ ...s, phase, running: false, endsAt: 0, left: phaseMs(phase, snap.settings) });
  },
  /** An untouched paused phase takes the new length; a started one keeps its time up to the new length. */
  configure(patch: Partial<PomodoroSettings>) {
    const old = snap.settings;
    const settings: PomodoroSettings = {
      focus: clamp(patch.focus, LIMITS.focus, old.focus),
      short: clamp(patch.short, LIMITS.short, old.short),
      long: clamp(patch.long, LIMITS.long, old.long),
      every: clamp(patch.every, LIMITS.every, old.every),
    };
    const s = snap.state;
    const full = phaseMs(s.phase, settings);
    const left = s.running ? s.left : s.left === phaseMs(s.phase, old) ? full : Math.min(s.left, full);
    commit({ ...s, left, streak: Math.min(s.streak, settings.every - 1) }, settings);
  },
};

export function usePomodoro(): Snapshot {
  return useSyncExternalStore(
    (cb) => (subs.add(cb), () => subs.delete(cb)),
    () => snap,
  );
}

if (typeof window !== "undefined") {
  document.addEventListener("visibilitychange", tick);
  if (snap.state.running) {
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    tick();
    schedule();
    paintTitle();
  }
}
