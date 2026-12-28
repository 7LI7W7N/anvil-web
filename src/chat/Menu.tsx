// Small popup menu at a screen point (SessionMenu look). Used for message right-click menus and the header tools menu.
import { Check } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { haptic } from "../lib/haptics";

export type MenuEntry = { key: string; label: string; icon: ReactNode; run: () => void; disabled?: boolean; checked?: boolean; danger?: boolean; title?: string };

export function Menu({ x, y, label, items, onClose }: { x: number; y: number; label: string; items: MenuEntry[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => haptic("tap"), []);

  useEffect(() => {
    const close = (e: Event) => {
      if (e.type === "pointerdown" && box.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      const btns = [...(box.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
      const i = btns.indexOf(document.activeElement as HTMLElement);
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowDown") btns[(i + 1) % btns.length]?.focus();
      else if (e.key === "ArrowUp") btns[(i - 1 + btns.length) % btns.length]?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Keep the menu inside the viewport, then focus its first enabled item.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))}px`;
    el.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [x, y]);

  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={label}
      className="fixed z-[3000] max-h-[calc(100dvh-16px)] w-60 overflow-y-auto overscroll-contain border border-[var(--shell-border)] bg-surface/95 py-1 shadow-[0_12px_40px_#00000080,inset_0_1px_0_#FFFFFF12] backdrop-blur-xl"
      style={{ left: x, top: y }}
      onContextMenu={e => e.preventDefault()}
    >
      <p className="eyebrow truncate px-2.5 pt-1 pb-1.5">{label}</p>
      {items.map(it => (
        <button
          key={it.key}
          type="button"
          role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
          aria-checked={it.checked}
          disabled={it.disabled}
          title={it.title}
          onClick={() => {
            haptic("tap");
            onClose();
            it.run();
          }}
          className={`cursor-target flex h-8 w-full items-center gap-2.5 px-2.5 text-left text-sm outline-none [@media(pointer:coarse)]:h-11 enabled:hover:bg-white/[0.08] enabled:focus-visible:bg-white/[0.08] disabled:opacity-40 ${it.danger ? "text-err" : "text-fg enabled:hover:text-heading enabled:focus-visible:text-heading"}`}
        >
          <span className={`grid w-4 place-items-center ${it.danger ? "" : "text-muted"}`}>{it.icon}</span>
          <span className="min-w-0 flex-1 truncate">{it.label}</span>
          {it.checked ? <Check size={14} strokeWidth={1.8} aria-hidden="true" className="text-accent-soft" /> : null}
        </button>
      ))}
    </div>,
    document.body,
  );
}
