import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import type { ModelInfo } from "../lib/protocol";
import type { Msg, Usage } from "./model";

/** Popover width; 26 cells of 8 px at a 10 px pitch fill its 264 px content box. */
const WIDTH = 288;
const CELLS = 26;
/** Ticks around the header dial. */
const TICKS = 24;
/** The provider usage breakdown is trusted only while it matches omp's own context figure (compaction or a model switch leaves the last reply stale). */
const AGREE = 0.12;

let models: Promise<ModelInfo[]> | undefined;
const loadModels = () => (models ??= api.models().catch(() => []));

type Item = { label: string; tokens: number; color: string };

const LABELS: [keyof Usage, string, string][] = [
  ["cacheRead", "Cached input", "var(--color-heat-3)"],
  ["cacheWrite", "Cache written", "var(--color-heat-2)"],
  ["input", "New input", "var(--color-heat-4)"],
  ["output", "Output", "var(--color-accent)"],
];

const fmt = (n: number) => n.toLocaleString("en-US");
const pct = (used: number, limit: number) => Math.min(999, Math.round((used / limit) * 100));

/** Segmented ring, the context meter's dial at header size. */
function Dial({ used, limit, size }: { used: number; limit: number; size: number }) {
  const lit = Math.min(TICKS, Math.ceil((used / limit) * TICKS));
  const over = used > limit;
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" width={size} height={size} className="shrink-0">
      {Array.from({ length: TICKS }, (_, i) => (
        <line
          key={i}
          x1="20"
          y1="2"
          x2="20"
          y2="9"
          strokeWidth="3"
          transform={`rotate(${(360 * i) / TICKS} 20 20)`}
          stroke={i < lit ? (over ? "var(--color-err)" : "var(--color-fg)") : "var(--color-line)"}
        />
      ))}
    </svg>
  );
}

/** Context window use for the session header. Live sessions pass omp's `tokens`/`window`; a saved session passes neither and is read from its last reply's usage and the model's window. */
export function SessionContext({ messages, tokens, window: limit }: { messages: readonly Msg[]; tokens?: number; window?: number }) {
  const [list, setList] = useState<ModelInfo[]>([]);
  const [at, setAt] = useState<Anchor | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const needLookup = limit == null;
  useEffect(() => {
    if (needLookup) void loadModels().then(setList);
  }, [needLookup]);

  const lastReply = messages.findLast(m => m.role === "assistant" && m.usage);
  const usage = lastReply?.role === "assistant" ? lastReply.usage : undefined;
  const sum = usage ? usage.input + usage.output + usage.cacheRead + usage.cacheWrite : 0;
  const reply = lastReply?.role === "assistant" ? lastReply.model : undefined;
  const window = limit ?? list.find(m => m.id === reply)?.contextWindow;
  const used = tokens ?? sum;
  if (!window || !used) return null;

  const agrees = usage != null && Math.abs(sum - used) <= used * AGREE;
  const items: Item[] = agrees && usage ? LABELS.flatMap(([k, label, color]) => (usage[k] > 0 ? [{ label, tokens: usage[k], color }] : [])) : [{ label: "In context", tokens: used, color: "var(--color-heat-3)" }];
  const over = used > window;

  const toggle = () => {
    const r = trigger.current?.getBoundingClientRect();
    // Hang the card below the session header's bottom line, not from the button, so it never covers the title band.
    const band = trigger.current?.closest("header")?.getBoundingClientRect();
    setAt(a => (a || !r ? null : { right: r.right, top: (band?.bottom ?? r.bottom) + 4, min: (band?.left ?? 0) + 8 }));
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={at != null}
        aria-label={`Context window, ${fmt(used)} of ${fmt(window)} tokens used`}
        title="Context window"
        onClick={toggle}
        className={`ghost cursor-target inline-flex h-8 shrink-0 items-center gap-2 px-2 tabular-nums hover:text-fg ${at ? "text-fg" : ""} ${over ? "text-err" : ""}`}
      >
        <Dial used={used} limit={window} size={16} />
        {pct(used, window)}%
        <ChevronDown size={12} strokeWidth={1.8} aria-hidden="true" className={`transition-transform duration-150 ${at ? "rotate-180" : ""}`} />
      </button>
      {at ? <ContextCard at={at} used={used} limit={window} items={items} onClose={() => setAt(null)} trigger={trigger} /> : null}
    </>
  );
}

/** Card position: right edge under the trigger, top below the header band, left edge kept inside the header's column. */
type Anchor = { right: number; top: number; min: number };

function ContextCard({ at, used, limit, items, onClose, trigger }: { at: Anchor; used: number; limit: number; items: Item[]; onClose: () => void; trigger: RefObject<HTMLButtonElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const [hot, setHot] = useState(-1);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !trigger.current?.contains(t)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      trigger.current?.focus();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("keydown", key);
    };
  }, [onClose, trigger]);

  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.style.left = `${Math.max(at.min, Math.min(at.right - el.offsetWidth, innerWidth - el.offsetWidth - 8))}px`;
  }, [at]);

  // Each cell belongs to the item whose running total first passes the cell's midpoint; past the last item it is free.
  let run = 0;
  const ends = items.map(it => (run += it.tokens) / limit);
  const owner = (i: number) => ends.findIndex(e => e >= (i + 0.5) / CELLS);
  const over = used > limit;

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label="Context window"
      className="fixed z-[3000] overflow-y-auto overscroll-contain border border-[var(--shell-border)] bg-surface/95 shadow-[0_12px_40px_#00000080] backdrop-blur-xl"
      style={{ top: at.top, width: WIDTH, left: at.right - WIDTH, maxHeight: `calc(100dvh - ${at.top}px - 8px)` }}
    >
      <div className="flex items-center gap-3 px-3 pt-3 pb-2">
        <Dial used={used} limit={limit} size={32} />
        <div className="min-w-0">
          <p className="text-sm leading-5 font-medium text-heading tabular-nums">
            <span className={over ? "text-err" : ""}>{pct(used, limit)}%</span> of context
          </p>
          <p className="font-mono text-[11px] leading-4 text-muted tabular-nums">
            {fmt(used)} / {fmt(limit)}
          </p>
        </div>
      </div>

      <div aria-hidden="true" className="pix-s flex gap-(--gap) px-3 pb-3">
        {Array.from({ length: CELLS }, (_, i) => {
          const o = owner(i);
          const item = items[o];
          return (
            <span
              key={i}
              className="pix-cell transition-opacity duration-150"
              style={{ background: item ? item.color : "var(--color-heat-0)", opacity: hot >= 0 && o !== hot ? 0.3 : 1 }}
            />
          );
        })}
      </div>

      <ul className="border-t border-[var(--shell-border)] py-1" onPointerLeave={() => setHot(-1)}>
        {items.map((it, i) => (
          <li
            key={it.label}
            onPointerEnter={() => setHot(i)}
            className="flex h-8 items-center gap-2.5 px-3 text-sm text-fg hover:bg-white/[0.06] pointer-coarse:h-11"
          >
            <span aria-hidden="true" className="pix-s pix-cell shrink-0" style={{ background: it.color }} />
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
            <span className="font-mono text-xs text-muted tabular-nums">{fmt(it.tokens)}</span>
          </li>
        ))}
      </ul>

      <p className="flex h-8 items-center justify-between border-t border-[var(--shell-border)] px-3 text-xs text-muted">
        <span>{over ? "Over limit by" : "Available"}</span>
        <span className={`font-mono tabular-nums ${over ? "text-err" : ""}`}>{fmt(Math.abs(limit - used))}</span>
      </p>
    </div>,
    document.body,
  );
}
