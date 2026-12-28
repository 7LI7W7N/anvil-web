import { Crosshair, Pause, Play, RotateCcw, Settings2, SkipForward, X } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Heatwave from "../components/reactbits/Heatwave/Heatwave";
import RubberSegment from "../components/reactbits/RubberSegment/RubberSegment";
import TimeWheel from "../components/reactbits/TimeWheel/TimeWheel";
import { usePalette } from "../shell/colors";
import { cellVars, colsIn, PX, spanOf, useWidth } from "../shell/pixel";
import { useMedia } from "../shell/prefs";
import { clock, LIMITS, PHASE_LABEL, pomodoro, usePomodoro, type Phase, type PomodoroSettings } from "./pomodoroStore";
import { useFocusTarget, setFocusTarget, useTodos } from "./todoStore";

/** The progress bar is columns of this many stacked cells (3 M rows = 42 px). */
const BAR_ROWS = 3;
const TICK_MS = 250;
const PHASES: Phase[] = ["focus", "short", "long"];
const PHASE_ITEMS = PHASES.map((p) => ({ value: p, label: PHASE_LABEL[p] }));
const LENGTH_ROWS: { key: "focus" | "short" | "long"; label: string }[] = [
  { key: "focus", label: "Focus" },
  { key: "short", label: "Short break" },
  { key: "long", label: "Long break" },
];
const coarse = () => matchMedia("(pointer: coarse)").matches;
const pad2 = (n: number) => String(n).padStart(2, "0");
const toWheel = (min: number) => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;

/** Clock in TICK_MS steps while `active`; 0 otherwise. Re-renders only when a step passes. */
function useTick(active: boolean): number {
  return useSyncExternalStore(
    active
      ? (cb) => {
          const t = window.setInterval(cb, TICK_MS);
          return () => clearInterval(t);
        }
      : () => () => {},
    () => (active ? Math.floor(Date.now() / TICK_MS) : 0),
  );
}

function NumberField({ id, label, unit, value, range, onCommit }: { id: string; label: string; unit: string; value: number; range: readonly [number, number]; onCommit: (n: number) => void }) {
  // Text being typed; null shows the saved value. Only whole numbers in range are saved, so a half-typed "1" of "15" never lands.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="t-body min-w-0">
        {label}
      </label>
      <span className="flex shrink-0 items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={range[0]}
          max={range[1]}
          value={draft ?? String(value)}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isInteger(n) && n >= range[0] && n <= range[1]) onCommit(n);
          }}
          onBlur={() => setDraft(null)}
          className="field cursor-target w-16 border border-line bg-bg px-2 text-right font-mono text-[16px] sm:text-sm pointer-coarse:h-11"
        />
        <span className="t-meta w-11">{unit}</span>
      </span>
    </div>
  );
}

function SettingsPopover({ settings, onClose }: { settings: PomodoroSettings; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const pal = usePalette();
  useEffect(() => {
    const away = (e: PointerEvent) => {
      // the toggle button lives outside the box and handles its own click
      if (e.target instanceof Element && !box.current?.contains(e.target) && !e.target.closest("[data-pomodoro-settings-toggle]")) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [onClose]);
  const rowHeight = coarse() ? 44 : 28;
  const setLength = (key: "focus" | "short" | "long", value: string) => {
    const [h = 0, m = 0] = value.split(":").map(Number);
    const [lo, hi] = LIMITS[key];
    pomodoro.configure({ ...settings, [key]: Math.min(hi, Math.max(lo, h * 60 + m)) });
  };
  const sheet = useMedia("(max-width: 639px)");
  const panel = (
    <div
      ref={box}
      role="group"
      aria-label="Pomodoro lengths"
      className={`flex flex-col gap-2 border border-line bg-raised p-3 shadow-[0_12px_40px_#00000080] ${
        sheet
          ? "fixed inset-x-0 bottom-0 z-[2500] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          : "absolute top-14 right-4 z-30 w-[19rem] min-[968px]:right-auto min-[968px]:left-[calc(100%-1.25rem)]"
      }`}
    >
      {sheet ? (
        <div className="flex min-h-8 items-center justify-between pointer-coarse:min-h-11">
          <span className="eyebrow">Timer lengths</span>
          <button type="button" aria-label="Close timer lengths" onClick={onClose} className="ghost cursor-target grid size-8 place-items-center pointer-coarse:size-11">
            <X size={15} aria-hidden />
          </button>
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-2">
        {LENGTH_ROWS.map((r) => (
          <div key={r.key} className="flex min-w-0 flex-col items-center gap-1.5">
            <TimeWheel
              ariaLabel={`${r.label} length, hours and minutes`}
              format="24h"
              visibleRows={3}
              rowHeight={rowHeight}
              fontSize={15}
              width={88}
              radius={0}
              surfaceColor={pal.bg}
              selectionColor={pal.highlight}
              inkColor={pal.glide.textColor}
              value={toWheel(settings[r.key])}
              onChange={(v) => setLength(r.key, v)}
            />
            <span className="t-meta">{r.label}</span>
          </div>
        ))}
      </div>
      <NumberField id="pomodoro-every" label="Long break every" unit="rounds" value={settings.every} range={LIMITS.every} onCommit={(n) => pomodoro.configure({ ...settings, every: n })} />
      <p className="t-meta m-0">Hours : minutes. Saved on this device.</p>
    </div>
  );
  // Phones: a bottom sheet over a scrim, portalled to <body> so it sits above the tab bar. Wider: a popover under the gear; at 968px+ it starts at the gear's
  // right edge and runs right over the to-do column, so the countdown stays visible; below that the to-do list is underneath, so it hangs from the gear.
  return sheet
    ? createPortal(
        <>
          <div aria-hidden className="fixed inset-0 z-[2400] bg-black/50" />
          {panel}
        </>,
        document.body,
      )
    : panel;
}

/** Timer half of the Focus pane: focus / break timer with a segmented progress bar. State survives reload (the phase end is a timestamp). */
export function FocusTimer() {
  const { state: s, settings } = usePomodoro();
  const tick = useTick(s.running);
  const [open, setOpen] = useState(false);
  const { todos } = useTodos();
  const pal = usePalette();
  const reduce = useReducedMotion();
  const targetId = useFocusTarget();

  const total = settings[s.phase] * 60_000;
  const left = s.running ? Math.min(total, Math.max(0, s.endsAt - tick * TICK_MS)) : s.left;
  const frac = total > 0 ? 1 - left / total : 0;
  const [barBox, barBoxWidth] = useWidth<HTMLDivElement>();
  const cell = barBoxWidth && colsIn(barBoxWidth, PX.m) < 16 ? PX.s : PX.m;
  const cols = barBoxWidth ? Math.max(1, colsIn(barBoxWidth, cell)) : 24;
  const filled = Math.floor(frac * cols);
  const started = s.running || left < total;
  const fill = s.phase === "focus" ? "bg-heat-4" : "bg-heat-3";
  // Heat layer: only once time has passed, hot in proportion to progress, frozen while paused, absent under reduced motion.
  const wave = !reduce && frac > 0;
  const openTodos = todos.filter((t) => !t.done);
  // A target that was finished or deleted elsewhere drops out of the select (its stored id is harmless).
  const target = openTodos.find((t) => t.id === targetId);
  const round = s.phase === "focus" ? `Round ${s.streak + 1} of ${settings.every}` : s.phase === "short" ? `Round ${s.streak} of ${settings.every} done` : "Cycle done";

  return (
    <div className="relative flex min-w-0 flex-col gap-3 p-4 sm:p-5">
      <div className="flex min-h-8 items-center justify-between gap-3 pointer-coarse:min-h-11">
        <div className="eyebrow">Focus</div>
        <div className="flex items-center gap-2">
          <span className="t-meta font-mono">{s.today} {s.today === 1 ? "round" : "rounds"} today</span>
          <button
            type="button"
            data-pomodoro-settings-toggle
            aria-label="Timer lengths"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="ghost cursor-target grid size-8 place-items-center pointer-coarse:size-11"
          >
            <Settings2 size={15} aria-hidden />
          </button>
        </div>
      </div>
      {open ? <SettingsPopover settings={settings} onClose={() => setOpen(false)} /> : null}

      <RubberSegment
        aria-label="Phase"
        items={PHASE_ITEMS}
        value={s.phase}
        onChange={(v) => pomodoro.select(PHASES.find((p) => p === v) ?? "focus")}
        size={coarse() ? "lg" : "sm"}
        radius={0}
        trackColor={pal.bg}
        thumbColor={pal.glide.accentColor}
        textColor={pal.glide.textColor}
        activeTextColor={pal.checkInk}
        className="max-w-full self-start"
      />

      <div className="flex flex-col gap-1">
        <div role="timer" aria-label={`${PHASE_LABEL[s.phase]} time left`} className="font-mono text-[56px] leading-none font-medium tracking-tight text-heading tabular-nums sm:text-[64px]">
          {clock(left)}
        </div>
        <div className="t-meta">{round}</div>
      </div>

      <div ref={barBox} className="min-w-0">
        <div className="pix-fit flex flex-col gap-2" style={{ ...cellVars(cell), width: spanOf(cols, cell) }}>
          <div role="progressbar" aria-label={`${PHASE_LABEL[s.phase]} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)} className="relative" style={{ height: spanOf(BAR_ROWS, cell) }}>
            {wave && filled > 0 ? (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-0 overflow-hidden"
                style={{
                  width: spanOf(filled, cell),
                  // wave shows only inside the cells: a repeating cell / gap mask along both axes
                  maskImage: "repeating-linear-gradient(to right, #000 0 var(--cell), transparent var(--cell) var(--pitch)), repeating-linear-gradient(to bottom, #000 0 var(--cell), transparent var(--cell) var(--pitch))",
                  maskComposite: "intersect",
                  WebkitMaskComposite: "source-in",
                }}
              >
                {/* The wave source sits at 92% of its canvas: at 136% wide it lands 25% past the leading edge, so waves arrive at the edge already formed. */}
                <div className="absolute inset-y-0 left-0 w-[136%]">
                  <Heatwave
                    colors={[...pal.heat]}
                    source="right"
                    heat={0.35 + frac * 0.9}
                    fill={0.3}
                    haze={0.15}
                    shimmer={0.6}
                    grain={0.1}
                    spacing={0.7}
                    opacity={0.85}
                    intro={false}
                    mouseInteraction={false}
                    clickWave={false}
                    paused={!s.running}
                    dpr={1}
                  />
                </div>
              </div>
            ) : null}
            <div className="absolute inset-0 grid grid-flow-col gap-(--gap)" style={{ gridTemplateColumns: `repeat(${cols}, var(--cell))`, gridTemplateRows: `repeat(${BAR_ROWS}, var(--cell))` }}>
              {Array.from({ length: cols * BAR_ROWS }, (_, i) => {
                const col = Math.floor(i / BAR_ROWS);
                return <span key={i} className={col < filled ? (wave ? "bg-heat-0" : fill) : col === filled && started ? "bg-heat-now" : "bg-heat-1"} />;
              })}
            </div>
          </div>
          <div className="t-meta flex h-4 justify-between font-mono leading-4 tabular-nums">
            <span>{clock(total - left)} elapsed</span>
            <span>{clock(total)} total</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={s.running ? pomodoro.pause : pomodoro.start}
          className="cta cursor-target flex h-9 min-w-28 items-center justify-center gap-2 px-4 pointer-coarse:h-11"
        >
          {s.running ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
          {s.running ? "Pause" : started ? "Resume" : "Start"}
        </button>
        <button type="button" aria-label="Reset phase" title="Reset" onClick={pomodoro.reset} className="ghost cursor-target grid size-9 place-items-center pointer-coarse:size-11">
          <RotateCcw size={15} aria-hidden />
        </button>
        <button type="button" aria-label="Skip to next phase" title="Skip" onClick={pomodoro.skip} className="ghost cursor-target grid size-9 place-items-center pointer-coarse:size-11">
          <SkipForward size={15} aria-hidden />
        </button>
      </div>

      <div className="t-meta flex min-w-0 items-center gap-2 border border-dashed border-line px-3 py-2">
        <Crosshair size={14} aria-hidden className="shrink-0" />
        <span className="shrink-0">Focusing on</span>
        {target ? (
          <>
            <span className="t-row min-w-0 flex-1 truncate text-heading">{target.text}</span>
            <button type="button" aria-label="Stop focusing on this" title="Clear" onClick={() => setFocusTarget(null)} className="ghost cursor-target grid size-8 shrink-0 place-items-center pointer-coarse:size-11">
              <X size={14} aria-hidden />
            </button>
          </>
        ) : (
          <span className="min-w-0 flex-1 truncate">nothing yet. Pick a task from the list.</span>
        )}
      </div>

      <div role="status" className="sr-only">
        {PHASE_LABEL[s.phase]} {s.running ? "running" : "ready"}
      </div>
    </div>
  );
}
