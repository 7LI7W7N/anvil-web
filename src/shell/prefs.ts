import { useSyncExternalStore } from "react";

export type Prefs = {
  /** Background intensity 0..100; written to `--vibe` (0..1) on :root. */
  vibe: number;
  cursor: boolean;
  anim: boolean;
  /** Page backdrop id from the registry in Backdrop.tsx ("none" turns it off). Drawn only while `anim` is on. */
  backdrop: string;
  /** Short vibrations on taps, sends, approvals and finished runs (Android). */
  haptics: boolean;
  /** Kokoro voice id for Read aloud (English voices only). */
  voice: string;
  /** Read-aloud speed, 0.5..2. */
  voiceSpeed: number;
  /** Colour scheme: sets `data-theme` on <html>; "purple" is the base token set in styles.css. */
  theme: "purple" | "mono";
};

const KEY = "anvil.prefs";

function load(): Prefs {
  let raw: Partial<Prefs> = {};
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
  } catch {}
  return {
    vibe: typeof raw.vibe === "number" ? Math.min(100, Math.max(0, raw.vibe)) : 60,
    cursor: raw.cursor !== false,
    anim: raw.anim !== false,
    backdrop: typeof raw.backdrop === "string" ? raw.backdrop : "gradient-ascii",
    haptics: raw.haptics !== false,
    voice: typeof raw.voice === "string" && /^[ab][fm]_[a-z]+$/.test(raw.voice) ? raw.voice : "af_heart",
    voiceSpeed: typeof raw.voiceSpeed === "number" ? Math.min(2, Math.max(0.5, raw.voiceSpeed)) : 1,
    theme: raw.theme === "mono" ? "mono" : "purple",
  };
}

let prefs = load();
const subs = new Set<() => void>();
const apply = () => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.setProperty("--vibe", String(prefs.vibe / 100));
  if (prefs.theme === "mono") root.dataset.theme = "mono";
  else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(root).getPropertyValue("--color-bg").trim());
};
apply();

export function setPrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
  apply();
  for (const f of subs) f();
}

export const getPrefs = (): Prefs => prefs;

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (cb) => (subs.add(cb), () => subs.delete(cb)),
    () => prefs,
  );
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
  );
}
