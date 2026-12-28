// Chat outline, Linear style: one hairline tick per user prompt at the left edge of the transcript. Hovering (or
// focusing, or tapping) the ticks opens a card listing the prompts; the active one tracks the scroll position.
// Built from the rendered `[data-user]` rows (MsgFrame `anchor`), so it follows the transcript's own paging and streaming.
import { useEffect, useRef, useState, type RefObject } from "react";

/** Left inset (16) + tick column (24) + gap to the transcript (16). */
const NAV = 56;
/** Transcript column max width (Pane's `max-w-3xl`). */
const COLUMN = 768;
/** Narrowest transcript column worth keeping beside the outline. */
const MIN_COLUMN = 640;
/** Grace period before the card closes when the pointer leaves it, so a diagonal move back does not flicker. */
const CLOSE_MS = 160;

const jump = (el: HTMLElement | undefined) =>
  el?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });

/** Scrolls `child` into view inside `parent` only, never the page or the transcript. */
function reveal(parent: HTMLElement | null, child: Element | null | undefined) {
  if (!parent || !(child instanceof HTMLElement)) return;
  const top = child.offsetTop - parent.offsetTop;
  if (top < parent.scrollTop) parent.scrollTop = top;
  else if (top + child.offsetHeight > parent.scrollTop + parent.clientHeight) parent.scrollTop = top + child.offsetHeight - parent.clientHeight;
}

export function PromptNav({ box, inner }: { box: RefObject<HTMLDivElement | null>; inner: RefObject<HTMLDivElement | null> }) {
  const els = useRef<HTMLElement[]>([]);
  const ticks = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const closing = useRef(0);
  const root = useRef<HTMLElement>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState(0);
  const shown = width >= NAV + MIN_COLUMN && labels.length >= 2;

  // When the centred column leaves less than NAV on the left (e.g. the side panel is open), pad the scroll box so the
  // column re-centres in the space right of the navigator: pad + (width - pad - COLUMN) / 2 = NAV.
  useEffect(() => {
    const root = box.current;
    if (!root) return undefined;
    root.style.paddingLeft = shown ? `${Math.max(0, 2 * NAV - (width - COLUMN))}px` : "";
    return () => {
      root.style.paddingLeft = "";
    };
  }, [box, shown, width]);

  useEffect(() => {
    const root = box.current;
    const content = inner.current;
    if (!root || !content) return undefined;
    let raf = 0;
    const scan = () => {
      raf = 0;
      els.current = [...content.querySelectorAll<HTMLElement>("[data-user]")];
      const next = els.current.map(e => (e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80));
      setLabels(prev => (prev.length === next.length && prev.every((l, i) => l === next[i]) ? prev : next));
    };
    const mo = new MutationObserver(() => {
      raf ||= requestAnimationFrame(scan);
    });
    mo.observe(content, { childList: true, subtree: true, characterData: true });
    // offsetWidth is the border box: unchanged by the padding set above, so padding never feeds back into `width`.
    const ro = new ResizeObserver(() => setWidth(root.offsetWidth));
    ro.observe(root, { box: "border-box" });
    scan();
    return () => {
      mo.disconnect();
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [box, inner]);

  // Active prompt = the last one at or above the top 25% of the scroll box. Computed from geometry on scroll (an
  // IntersectionObserver misses a prompt that jumps from above the band to below it in one frame, e.g. Home or a click jump).
  useEffect(() => {
    const root = box.current;
    if (!root) return undefined;
    let raf = 0;
    const update = () => {
      raf = 0;
      const line = root.getBoundingClientRect().top + root.clientHeight * 0.25;
      let a = 0;
      els.current.forEach((el, i) => {
        if (el.getBoundingClientRect().top <= line) a = i;
      });
      setActive(a);
    };
    const onScroll = () => {
      raf ||= requestAnimationFrame(update);
    };
    update();
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [box, labels]);

  useEffect(() => {
    reveal(ticks.current, ticks.current?.children[active]);
    if (open) reveal(list.current, list.current?.children[active]);
  }, [active, shown, open]);

  useEffect(() => () => clearTimeout(closing.current), []);

  // Touch has no hover: a tap anywhere outside the outline closes it.
  useEffect(() => {
    if (!open) return undefined;
    const down = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]);

  if (!shown) return null;

  const show = () => {
    clearTimeout(closing.current);
    setOpen(true);
  };
  const hide = () => {
    clearTimeout(closing.current);
    closing.current = window.setTimeout(() => setOpen(false), CLOSE_MS);
  };

  return (
    <nav
      ref={root}
      aria-label="Prompts in this chat"
      className="absolute top-4 bottom-14 left-4"
      onPointerEnter={e => e.pointerType === "mouse" && show()}
      onPointerLeave={e => e.pointerType === "mouse" && hide()}
      onFocus={show}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={e => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <button
        type="button"
        aria-label={`Outline: ${labels.length} prompts`}
        aria-expanded={open}
        aria-controls="prompt-outline"
        onClick={() => setOpen(true)}
        className="cursor-target block w-6 py-1 outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover pointer-coarse:-mr-5 pointer-coarse:w-11 pointer-coarse:min-h-11"
      >
        <span ref={ticks} aria-hidden="true" className="flex max-h-[min(60vh,32rem)] flex-col gap-[7px] overflow-hidden">
          {labels.map((_, i) => (
            <span key={i} className={`block h-px shrink-0 transition-[width,background-color] duration-150 ${i === active ? "w-4 bg-fg" : "w-2 bg-faint/60"}`} />
          ))}
        </span>
      </button>

      {open ? (
        <div id="prompt-outline" className="absolute top-0 left-0 z-10 w-72 border border-[var(--shell-border-strong)] bg-surface shadow-[0_12px_32px_-12px_#000c]">
          <p className="flex h-8 items-center justify-between border-b border-[var(--shell-border)] px-3 font-mono text-[11px] text-faint">
            <span>Prompts</span>
            <span className="tabular-nums">{active + 1} / {labels.length}</span>
          </p>
          <ol ref={list} className="max-h-[min(60vh,32rem)] overflow-y-auto overscroll-contain py-1" data-lenis-prevent>
            {labels.map((l, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-current={i === active ? "true" : undefined}
                  onClick={() => {
                    jump(els.current[i]);
                    setOpen(false);
                  }}
                  className="cursor-target flex h-7 w-full items-center gap-2 px-3 text-left text-[12px] text-muted hover:bg-[var(--surface-ghost)] hover:text-fg focus-visible:bg-[var(--surface-ghost)] focus-visible:text-fg focus-visible:outline-none aria-[current]:text-fg pointer-coarse:h-11"
                >
                  <span aria-hidden="true" className={`h-px shrink-0 ${i === active ? "w-3 bg-fg" : "w-2 bg-faint/60"}`} />
                  <span className="truncate">{l || "(image)"}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </nav>
  );
}
