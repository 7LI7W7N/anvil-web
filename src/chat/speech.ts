// Read aloud with local Kokoro (POST /api/tts), one message at a time. Text is cleaned of markdown and code first, then
// read in sentence-packed chunks: the next chunk is synthesised while the current one plays, so speech starts fast.
import { useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { getPrefs } from "../shell/prefs";

/** English Kokoro v1.0 voices: a = American, b = British; f/m = female/male. */
export const VOICES: { id: string; label: string }[] = [
  ...["heart", "bella", "nicole", "aoede", "kore", "sarah", "nova", "sky", "alloy", "jessica", "river"].map((n) => ({ id: `af_${n}`, label: `${cap(n)} · US female` })),
  ...["michael", "fenrir", "puck", "echo", "eric", "liam", "onyx", "adam", "santa"].map((n) => ({ id: `am_${n}`, label: `${cap(n)} · US male` })),
  ...["emma", "isabella", "alice", "lily"].map((n) => ({ id: `bf_${n}`, label: `${cap(n)} · UK female` })),
  ...["george", "fable", "lewis", "daniel"].map((n) => ({ id: `bm_${n}`, label: `${cap(n)} · UK male` })),
];

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Markdown to plain speakable text: code blocks, tables, images and URLs are dropped; markers are stripped. */
export function toSpeech(md: string): string {
  return md
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .split("\n")
    .filter((l) => !/^\s*\|/.test(l) && !/^\s*([-*_]\s*){3,}$/.test(l))
    .map((l) =>
      l
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/https?:\/\/\S+/g, "")
        .replace(/^\s*#{1,6}\s+(.*?)\s*#*\s*$/, (_m, h: string) => (/[.!?:]$/.test(h) ? h : `${h}.`))
        .replace(/^\s*>+\s?/, "")
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
        .replace(/`([^`]*)`/g, "$1")
        .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
        .replace(/(^|[^\w*])[*_](\S(?:.*?\S)?)[*_](?=[^\w*]|$)/g, "$1$2")
        .trim(),
    )
    .join("\n")
    .replace(/\n{2,}/g, "\n\n")
    .trim();
}

/** Paragraphs split into sentences, packed into chunks of at most `max` characters (a longer sentence stays whole). */
export function chunks(text: string, max = 350): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n+/)) {
    let cur = "";
    for (const s of para.split(/(?<=[.!?])\s+/)) {
      if (cur && cur.length + s.length + 1 > max) {
        out.push(cur);
        cur = s;
      } else cur = cur ? `${cur} ${s}` : s;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

type Phase = "loading" | "playing";
let current: { key: string; phase: Phase; stop: () => void } | null = null;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

/** This message's read-aloud phase, or null when it is not being read. */
export function useSpeech(key: string): Phase | null {
  return useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => (current?.key === key ? current.phase : null),
  );
}

/** Start reading `text`, or stop if `key` is already being read. Starting another message stops the current one. */
export function toggleSpeech(key: string, text: string): void {
  const stopping = current?.key === key;
  current?.stop();
  current = null;
  changed();
  if (stopping) return;
  const parts = chunks(toSpeech(text));
  if (!parts.length) {
    toast({ title: "Nothing to read in this message" });
    return;
  }
  const ac = new AbortController();
  const audio = new Audio();
  const me = {
    key,
    phase: "loading" as Phase,
    stop: () => {
      ac.abort();
      audio.pause();
      window.speechSynthesis?.cancel();
    },
  };
  current = me;
  changed();
  void play(me, parts, ac.signal, audio).finally(() => {
    if (current === me) {
      current = null;
      changed();
    }
  });
}

async function play(me: { phase: Phase }, parts: string[], signal: AbortSignal, audio: HTMLAudioElement): Promise<void> {
  const { voice, voiceSpeed } = getPrefs();
  const fetchPart = (i: number) => {
    const p = api.tts(parts[i], voice, voiceSpeed, signal);
    p.catch(() => {}); // a prefetch may fail while the previous part still plays; it is awaited (and reported) in turn
    return p;
  };
  let next = fetchPart(0);
  for (let i = 0; i < parts.length; i++) {
    let blob: Blob;
    try {
      blob = await next;
    } catch (e) {
      if (signal.aborted) return;
      if (i === 0) return fallback(me, parts.join(" "), signal, e);
      toast({ title: "Read aloud stopped", description: e instanceof Error ? e.message : String(e), tone: "error" });
      return;
    }
    if (i + 1 < parts.length) next = fetchPart(i + 1);
    const url = URL.createObjectURL(blob);
    try {
      audio.src = url;
      me.phase = "playing";
      changed();
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error("audio could not be played"));
      signal.addEventListener("abort", () => resolve(), { once: true });
      audio.play().catch(reject);
      await promise;
    } catch (e) {
      if (!signal.aborted) toast({ title: "Read aloud stopped", description: e instanceof Error ? e.message : String(e), tone: "error" });
      return;
    } finally {
      URL.revokeObjectURL(url);
    }
    if (signal.aborted) return;
  }
}

/** Kokoro unavailable: say so, then read with the browser's built-in voice. */
function fallback(me: { phase: Phase }, text: string, signal: AbortSignal, err: unknown): Promise<void> {
  toast({ title: "Local voice unavailable, using the browser voice", description: err instanceof Error ? err.message : String(err), tone: "error" });
  const synth = window.speechSynthesis;
  if (!synth) return Promise.resolve();
  const { promise, resolve } = Promise.withResolvers<void>();
  const u = new SpeechSynthesisUtterance(text);
  u.onend = () => resolve();
  u.onerror = () => resolve();
  signal.addEventListener("abort", () => resolve(), { once: true });
  me.phase = "playing";
  changed();
  synth.speak(u);
  return promise;
}
