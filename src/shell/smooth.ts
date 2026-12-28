import { useEffect, type RefObject } from "react";
import Lenis from "lenis";

/** Mark a page-level scroll container (the element that owns `overflow-y: auto`, with one content child) to smooth its wheel scrolling. */
const SMOOTH_ATTR = "data-smooth";

/**
 * One Lenis instance per `[data-smooth]` scroller under `host`, attached and torn down as views mount and unmount.
 * Wrapper mode: the scroller is the wrapper, its first child the content.
 * Touch stays native (no `syncTouch`) so phones keep their own momentum and rubber-banding.
 * Nested scrollers (planner grid, menus, code blocks, chip rows) scroll natively via `allowNestedScroll`; `data-lenis-prevent` also opts one out.
 * Scrollers that drive their own position (chat transcript stick-to-bottom) are simply not marked.
 */
export function useSmoothScroll(host: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const root = host.current;
    if (!enabled || !root) return undefined;
    const live = new Map<HTMLElement, { lenis: Lenis; content: Element }>();
    let frame = 0;

    const sync = () => {
      frame = 0;
      for (const [el, slot] of live) {
        // A swapped first child leaves Lenis observing a detached node, so rebuild.
        if (el.isConnected && el.firstElementChild === slot.content) continue;
        slot.lenis.destroy();
        live.delete(el);
      }
      for (const el of root.querySelectorAll<HTMLElement>(`[${SMOOTH_ATTR}]`)) {
        const content = el.firstElementChild;
        if (!content || live.has(el)) continue;
        live.set(el, { lenis: new Lenis({ wrapper: el, content: content as HTMLElement, autoRaf: true, allowNestedScroll: true, virtualScroll: ({ event }) => !(event instanceof WheelEvent && event.shiftKey) }), content });
      }
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };

    sync();
    const watch = new MutationObserver(queue);
    watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: [SMOOTH_ATTR] });
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      for (const { lenis } of live.values()) lenis.destroy();
    };
  }, [host, enabled]);
}
