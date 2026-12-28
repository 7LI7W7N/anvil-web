// Renders src/lib/toast.ts with SwipeToast: bottom-right stack on desktop, full-width above the safe area on phones.
import { Check, CircleAlert, Info } from "lucide-react";
import type { ReactNode } from "react";
import SwipeToast from "../components/reactbits/SwipeToast/SwipeToast";
import { dismissToast, useToasts, type Toast } from "../lib/toast";
import { usePalette } from "./colors";
import { useMedia } from "./prefs";

const MAX_VISIBLE = 3;
const ICON: Record<NonNullable<Toast["tone"]>, ReactNode> = { info: <Info />, success: <Check />, error: <CircleAlert /> };

export function ToastHost() {
  const pal = usePalette();
  const toasts = useToasts();
  const phone = useMedia("(max-width: 639px)");
  // Newest on top; only the newest few mount, older ones appear again as these close.
  const shown = toasts.slice(-MAX_VISIBLE).reverse();
  return (
    <div
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-3 bottom-[max(calc(var(--tabbar-h,0px)_+_0.75rem),env(safe-area-inset-bottom))] z-[4000] flex flex-col items-stretch sm:inset-x-auto sm:right-4 sm:bottom-[calc(var(--tabbar-h,0px)_+_1rem)] sm:w-[356px]"
    >
      {shown.map(t => {
        const tone = pal.toast[t.tone ?? "info"];
        return (
          <div key={t.id} className="pointer-events-auto w-full">
            <SwipeToast
              inline
              radius={0}
              width={phone ? Math.min(window.innerWidth - 24, 640) : 356}
              title={t.title}
              description={t.description}
              icon={ICON[t.tone ?? "info"]}
              background={tone.background}
              color="#ffffff"
              fuseColor={tone.fuse}
              duration={t.duration ?? 6000}
              actionLabel={t.action?.label}
              onAction={t.action?.run}
              onClose={() => dismissToast(t.id)}
            />
          </div>
        );
      })}
    </div>
  );
}
