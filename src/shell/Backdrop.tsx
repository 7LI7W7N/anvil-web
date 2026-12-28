import type { ComponentType } from "react";
import GradientASCII from "../components/reactbits/GradientASCII/GradientASCII";
import { usePalette } from "./colors";
import { useMedia, usePrefs } from "./prefs";

type BackdropProps = { small: boolean };

function GradientAsciiBackdrop({ small }: BackdropProps) {
  const pal = usePalette();
  return <GradientASCII colors={pal.ascii} shape="horizon" cellSize={small ? 14 : 18} dpr={small ? 1 : undefined} clickEffect="none" className="h-full w-full" />;
}

/** Page backdrops. To add one: vendor it under src/components/reactbits/ (https://reactbits.dev/c/animations), wrap it in a
 *  `({ small }) => …` component that fills its parent, and add a row here; Settings > Appearance lists every row. */
export const BACKDROPS: { id: string; label: string; component: ComponentType<BackdropProps> | null }[] = [
  { id: "gradient-ascii", label: "GradientASCII", component: GradientAsciiBackdrop },
  { id: "none", label: "None", component: null },
];

const FADE = "linear-gradient(to bottom, black 0%, black 40%, transparent 100%)";

/** Full-page animation behind a view: put it first inside a `relative overflow-hidden` wrapper. Off when the animation pref
 *  is off, the user prefers reduced motion, or the chosen backdrop is "none". */
export function Backdrop() {
  const { anim, backdrop } = usePrefs();
  const Active = (BACKDROPS.find((b) => b.id === backdrop) ?? BACKDROPS[0])?.component ?? null;
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const small = useMedia("(max-width: 767px)");
  if (!anim || reduced || !Active) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ opacity: "var(--vibe)", maskImage: FADE, WebkitMaskImage: FADE }}>
      <Active small={small} />
    </div>
  );
}
