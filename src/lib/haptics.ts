// Short vibrations for touch feedback (Android Chrome; iOS Safari has no Vibration API, so this is a no-op there).
// Chrome only vibrates after the user has interacted with the page, so a finished run buzzes once you have tapped once.
import { getPrefs } from "../shell/prefs";

const PATTERN = {
  tap: 8,
  success: [14, 70, 22],
  warn: [24, 90, 24],
  error: [36, 60, 36, 60, 36],
} satisfies Record<string, VibratePattern>;

export type Haptic = keyof typeof PATTERN;

export function haptic(kind: Haptic): void {
  if (getPrefs().haptics && typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(PATTERN[kind]);
}
