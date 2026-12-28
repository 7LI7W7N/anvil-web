import TechText from "../components/reactbits/TechText/TechText";
import { usePrefs } from "./prefs";
import { usePalette } from "./colors";

const MONO = '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

/** "Anvil" in TechText. The canvas fits itself inside its parent, so the parent MUST have a height. */
export function Wordmark({ hero = false }: { hero?: boolean }) {
  const pal = usePalette();
  const { anim } = usePrefs();
  return (
    <TechText
      text="Anvil"
      fontFamily={MONO}
      fontWeight={700}
      letterSpacing={hero ? 0.04 : 0.06}
      color={pal.glide.textColor}
      accentColor={pal.accent}
      align={hero ? "center" : "left"}
      intro={hero && anim ? "assemble" : "none"}
      reach={hero ? 220 : 60}
      labels={hero}
      selection={hero}
      draggable={hero && anim}
      sweep={anim}
      specks={hero ? 15 : 0}
      strokeWidth={hero ? 1 : 0.5}
      dashLength={hero ? 2 : 1.5}
      dashGap={hero ? 3 : 2.5}
    />
  );
}
