import { useSyncExternalStore } from "react";

/** Colours that cannot be CSS vars: canvas and WebGL pixels, ReactBits colour props. Everything else uses the tokens in styles.css. */
type Glide = { surfaceColor: string; highlightColor: string; accentColor: string; textColor: string };
type Tone = { background: string; fuse: string };

export type Palette = {
  accent: string;
  soft: string;
  /** Deep accent: radar and slider range. */
  mid: string;
  bg: string;
  surface: string;
  highlight: string;
  line: string;
  /** Icon and caption grey on pickers and cards. */
  dim: string;
  marker: string;
  /** Mark drawn on an accent-filled checkbox. */
  checkInk: string;
  ok: string;
  glide: Glide;
  /** The approval picker keeps GlideSelect's own defaults in purple. */
  approval: Partial<Glide>;
  /** StatusMark colours; purple keeps the component defaults. */
  mark: { doneColor?: string; errorColor?: string };
  live: { idle: string; active: string };
  sideLive: { idle: string; active: string };
  heat: readonly [string, string, string, string, string];
  /** Heat chart exception colours: now/active and alert. */
  heatNow: string;
  heatAlert: string;
  /** Home background gradient ramp, dark to light. */
  ascii: string[];
  toast: { info: Tone; success: Tone; error: Tone };
  /** Language colours are replaced by one neutral colour and avatars are greyscale. */
  gray: boolean;
};

const glide = (surfaceColor: string, highlightColor: string, accentColor: string): Glide => ({ surfaceColor, highlightColor, accentColor, textColor: "#F5F5F5" });

const purple: Palette = {
  accent: "#A855F7",
  soft: "#CF9DFF",
  mid: "#7C3AED",
  bg: "#0C0B10",
  surface: "#141319",
  highlight: "#2A2833",
  line: "#26242E",
  dim: "#AAAAAA",
  marker: "#4A4258",
  checkInk: "#FFFFFF",
  ok: "#4ADE80",
  glide: glide("#141319", "#2A2833", "#CF9DFF"),
  approval: {},
  mark: {},
  live: { idle: "#AAAAAA", active: "#CF9DFF" },
  sideLive: { idle: "#8B8A9B", active: "#A78BFA" },
  heat: ["#1A1920", "#2E2B38", "#4A4558", "#7A6E96", "#B79CF0"],
  heatNow: "#A855F7",
  heatAlert: "#FC7840",
  ascii: ["#0C0B10", "#2A0F5E", "#7C3AED", "#CF9DFF"],
  toast: {
    info: { background: "#141319", fuse: "#CF9DFF" },
    success: { background: "#14231A", fuse: "#4ADE80" },
    error: { background: "#2A1518", fuse: "#F87171" },
  },
  gray: false,
};

const mono: Palette = {
  accent: "#D4D4D4",
  soft: "#F5F5F5",
  mid: "#8C8C8C",
  bg: "#0A0A0A",
  surface: "#141414",
  highlight: "#303030",
  line: "#2E2E2E",
  dim: "#A3A3A3",
  marker: "#4A4A4A",
  checkInk: "#0A0A0A",
  ok: "#B8B8B8",
  glide: glide("#141414", "#303030", "#F5F5F5"),
  approval: glide("#141414", "#303030", "#F5F5F5"),
  mark: { doneColor: "#B8B8B8", errorColor: "#FFFFFF" },
  live: { idle: "#A3A3A3", active: "#F5F5F5" },
  sideLive: { idle: "#9E9E9E", active: "#F5F5F5" },
  heat: ["#1C1C1C", "#303030", "#575757", "#8F8F8F", "#E5E5E5"],
  heatNow: "#FFFFFF",
  heatAlert: "#FC7840",
  ascii: ["#0A0A0A", "#1A1A1A", "#8C8C8C", "#D4D4D4"],
  toast: {
    info: { background: "#141414", fuse: "#F5F5F5" },
    success: { background: "#1F1F1F", fuse: "#B8B8B8" },
    error: { background: "#2B2B2B", fuse: "#FFFFFF" },
  },
  gray: true,
};

const PALETTES = { purple, mono };

function onThemeChange(cb: () => void) {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => mo.disconnect();
}

/** The palette follows the theme actually on <html> (data-theme), however it got there (Settings, the saved pref, or set directly), not only the pref state. */
export const usePalette = (): Palette => PALETTES[useSyncExternalStore(onThemeChange, () => (document.documentElement.dataset.theme === "mono" ? "mono" : "purple"))];
