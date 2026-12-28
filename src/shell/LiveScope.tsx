import { useEffect, useRef, useState } from "react";
import Radar from "../components/reactbits/Radar/Radar";
import { go } from "../lib/nav";
import type { LiveInfo } from "../lib/protocol";
import { usePalette } from "./colors";

// The disc spans SCALE of the square box: overlay positions use the same radius, in percent of the box.
const SCALE = 0.9;
const R = SCALE * 50;
const TAU = Math.PI * 2;
// A contact stays lit for this much sweep angle after the beam passes it (about the trail's visible length).
const AFTERGLOW = 1.3;

const hash = (s: string, salt: number) => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

/** Fixed spot per session so a contact never jumps between renders. Bearing is clockwise from north, like Radar's sweep. */
const place = (key: string) => {
  const bearing = hash(key, 1) * TAU;
  const r = 0.28 + hash(key, 2) * 0.58;
  return { bearing, left: 50 + Math.sin(bearing) * r * R, top: 50 - Math.cos(bearing) * r * R };
};

const busy = (s: LiveInfo) => s.status === "running" || s.status === "starting";
const base = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;

export function LiveScope({ live, small }: { live: LiveInfo[]; small: boolean }) {
  const pal = usePalette();
  const dots = useRef(new Map<string, { bearing: number; el: HTMLElement }>());
  const working = live.filter(busy);
  const lead = working[0] ?? live[0];
  const signal = working.length ? "tracking" : live.length ? "idle" : "lost";
  // Radar sweeps once per 6 s at speed 1: full speed while an agent works, a slow idle sweep otherwise.
  const speed = working.length ? 1 : 1 / 3;

  // Radar's disc radius is scale × min(card width, height) / 2, centred on the card (the label rows are equal, so the
  // square box sits at the card centre). Match the disc to SCALE × the square box.
  const card = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.8);
  useEffect(() => {
    const c = card.current;
    const b = box.current;
    if (!c || !b) return;
    const fit = () => setScale((SCALE * b.offsetWidth) / Math.max(1, Math.min(c.offsetWidth, c.offsetHeight)));
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    ro.observe(b);
    return () => ro.disconnect();
  }, []);

  const onSweep = (angle: number) => {
    for (const d of dots.current.values()) {
      const behind = (((angle - d.bearing) % TAU) + TAU) % TAU;
      d.el.style.setProperty("--ping", behind < AFTERGLOW ? (1 - behind / AFTERGLOW).toFixed(3) : "0");
    }
  };

  return (
    <div
      ref={card}
      className="relative flex flex-col gap-3 border border-line bg-bg/40 bg-[radial-gradient(circle,#FFFFFF0D_1px,transparent_0)] bg-[size:14px_14px] p-4"
    >
      {/* The canvas fills the whole card so its glow and grain have no visible edge; `scale` shrinks the disc onto the
          square box. Radar's root is `relative h-full w-full`, so an absolute wrapper positions it. */}
      <div className="absolute inset-0">
        <Radar
          color={pal.mid}
          speed={speed}
          targets={0}
          clutter={0}
          ringCount={3}
          spokeCount={0}
          ticks={false}
          glow={0.7}
          gridOpacity={1.1}
          scale={scale}
          dpr={small ? 1 : undefined}
          mouseInteraction={false}
          onSweep={onSweep}
        />
      </div>
      <div className="relative flex justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.2em] text-faint">
        <span>Sweep {(6 / speed).toFixed(1).padStart(4, "0")}s</span>
        <span className="min-w-0 truncate">Sector {lead ? base(lead.cwd) : "--"}</span>
      </div>

      <div ref={box} className="relative mx-auto aspect-square w-full max-w-64 max-sm:max-w-48">
        <svg viewBox="-50 -50 100 100" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
          {Array.from({ length: 12 }, (_, i) => (
            <line key={i} x1="0" y1={-R} x2="0" y2={-R + 2.2} transform={`rotate(${i * 30})`} stroke="var(--color-muted)" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
          ))}
          <rect x="-1.2" y="-1.2" width="2.4" height="2.4" fill="#ffffff" />
        </svg>
        {live.map((s) => {
          const p = place(s.key);
          const on = busy(s);
          return (
            <button
              key={s.key}
              type="button"
              title={s.title || "Untitled"}
              aria-label={`Open ${s.title || "Untitled"}`}
              onClick={() => go({ kind: "live", key: s.key })}
              ref={(el) => {
                if (el) dots.current.set(s.key, { bearing: p.bearing, el });
                else dots.current.delete(s.key);
              }}
              style={{ left: `${p.left}%`, top: `${p.top}%` }}
              className="cursor-target group absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center pointer-coarse:size-11 [--ping:0]"
            >
              <span
                className="absolute size-4 border border-accent-soft opacity-[calc(var(--ping)*0.7)] [transform:scale(calc(2-var(--ping)))]"
                aria-hidden="true"
              />
              <span className={`relative size-1.5 ${on ? "bg-accent-soft" : "bg-faint"} group-hover:bg-heading`} aria-hidden="true">
                <span className="absolute inset-0 bg-heading opacity-[var(--ping)]" />
              </span>
            </button>
          );
        })}
      </div>

      <div className="relative flex justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.2em] text-faint">
        <span>Contacts: {String(live.length).padStart(2, "0")}</span>
        <span className={working.length ? "text-accent-soft" : undefined}>Signal: {signal}</span>
      </div>
    </div>
  );
}
