// Per-message action toolbar (hover on desktop, always visible on phones) + the same actions on right-click.
import { Check, Copy, LoaderCircle, Volume2, VolumeX } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Menu, type MenuEntry } from "./Menu";
import { toggleSpeech, useSpeech } from "./speech";
import { haptic } from "../lib/haptics";

export const ICON = { size: 14, strokeWidth: 1.8, "aria-hidden": true } as const;

export function useCopy(): [boolean, (text: string) => void] {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const t = window.setTimeout(() => setDone(false), 1200);
    return () => clearTimeout(t);
  }, [done]);
  return [done, text => void navigator.clipboard.writeText(text).then(() => setDone(true), () => {})];
}

/** `copy` is always first; `items` are the live-session extras (edit, fork, regenerate). `read`: text for the Read aloud action. `anchor`: user-message index the chat navigator scrolls to. */
export function MsgFrame({ copy, items, end, read, anchor, children }: { copy: string; items: MenuEntry[]; end?: boolean; read?: string; anchor?: number; children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [copied, doCopy] = useCopy();
  const reading = useSpeech(read ?? "");
  const all: MenuEntry[] = [
    { key: "copy", label: copied ? "Copied" : "Copy", icon: copied ? <Check {...ICON} /> : <Copy {...ICON} />, run: () => doCopy(copy) },
    ...(read
      ? [
          {
            key: "read",
            label: reading === "loading" ? "Preparing voice… (click to stop)" : reading ? "Stop reading" : "Read aloud",
            icon: reading === "loading" ? <LoaderCircle {...ICON} className="animate-spin motion-reduce:animate-none" /> : reading ? <VolumeX {...ICON} /> : <Volume2 {...ICON} />,
            run: () => toggleSpeech(read, read),
          },
        ]
      : []),
    ...items,
  ];
  return (
    <div
      data-user={anchor}
      className="reveal flex min-w-0 flex-col gap-0.5"
      onContextMenu={e => {
        if (window.getSelection()?.toString()) return; // keep the native menu for selected text
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {children}
      <div role="toolbar" aria-label="Message actions" className={`reveal-item flex gap-0.5 ${end ? "justify-end" : ""}`}>
        {all.map(it => (
          <button
            key={it.key}
            type="button"
            aria-label={it.label}
            title={it.title ?? it.label}
            disabled={it.disabled}
            onClick={() => {
              haptic("tap");
              it.run();
            }}
            className="cursor-target grid h-8 w-8 place-items-center text-muted outline-none enabled:hover:bg-white/[0.08] enabled:hover:text-fg focus-visible:bg-white/[0.08] disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          >
            {it.icon}
          </button>
        ))}
      </div>
      {menu ? <Menu x={menu.x} y={menu.y} label="Message" items={all} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
