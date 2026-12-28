// Small controls shared by the skill list and its detail panel.
import { useEffect, useRef, useState, type FormEvent } from "react";
import SquishSwitch from "../components/reactbits/SquishSwitch/SquishSwitch";
import GlideSelect from "../components/reactbits/GlideSelect/GlideSelect";
import { usePalette } from "../shell/colors";
import { useMedia } from "../shell/prefs";

/** One-line description that expands in place. "Show more" only appears when the line is actually clipped. */
export function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || open) return undefined;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, text]);

  if (!text) return <p className="t-meta italic">No description.</p>;
  return (
    <div className={`flex min-w-0 gap-2 ${open ? "flex-col items-start" : `items-baseline ${clipped ? "pointer-coarse:items-center" : ""}`}`}>
      <p ref={ref} className={`t-meta min-w-0 ${open ? "" : "flex-1 truncate"}`}>{text}</p>
      {open || clipped ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="t-meta cursor-target inline-flex shrink-0 items-center text-accent-soft hover:text-accent-hover pointer-coarse:min-h-11 pointer-coarse:min-w-11">
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}

/** role=switch (SquishSwitch, drag or tap). Its hit area is padded out to 44px high; colours are tokens, so both themes follow. */
export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center">
      <SquishSwitch
        checked={on}
        onChange={onChange}
        ariaLabel={label}
        width={36}
        height={20}
        radius={0}
        trackColor="var(--color-raised)"
        trackOnColor="var(--color-accent)"
        ringColor="var(--color-line)"
        thumbColor="var(--color-muted)"
        thumbOnColor="var(--color-on-accent)"
        className="cursor-target"
      />
    </span>
  );
}

const NONE = "\u0000none";

/** Compact picker for list rows (about 140px, the app's GlideSelect). Moving to a new group is done in the detail panel. */
export function RowGroup({ value, groups, label, onChange }: { value: string | null; groups: string[]; label: string; onChange: (group: string | null) => void }) {
  const coarse = useMedia("(pointer: coarse)");
  const glide = { ...usePalette().glide, radius: 0, size: coarse ? "lg" : "sm", showTags: false } as const;
  return (
    <GlideSelect
      {...glide}
      ariaLabel={label}
      menuWidth={180}
      align="right"
      className="w-[140px] shrink-0 [&>button]:w-full [&>button]:justify-between [&>button>span:first-child]:truncate"
      value={value ?? NONE}
      options={[{ value: NONE, label: "Ungrouped" }, ...groups.map(g => ({ value: g, label: g }))]}
      onChange={v => onChange(v === NONE ? null : v)}
    />
  );
}

const NEW = "\u0000new";

/** Group picker: existing groups, none, or a new name typed in place. `groups` must include `value`. */
export function GroupSelect({ value, groups, label, onChange }: { value: string | null; groups: string[]; label: string; onChange: (group: string | null) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = draft.trim();
    if (!name) return;
    setAdding(false);
    setDraft("");
    onChange(name);
  };

  if (adding) {
    return (
      <form onSubmit={submit} onKeyDown={e => e.key === "Escape" && setAdding(false)} className="flex min-w-0 items-center gap-2">
        <input autoFocus className="field h-8 min-w-0 flex-1 text-[16px] sm:text-sm pointer-coarse:h-11" aria-label="New group name" maxLength={40} placeholder="New group" value={draft} onChange={e => setDraft(e.target.value)} />
        <button type="submit" className="cta cursor-target h-8 px-3 pointer-coarse:h-11">Add</button>
        <button type="button" onClick={() => setAdding(false)} className="ghost cursor-target h-8 px-3 pointer-coarse:h-11">Cancel</button>
      </form>
    );
  }
  return (
    <select
      aria-label={label}
      value={value ?? ""}
      onChange={e => (e.target.value === NEW ? setAdding(true) : onChange(e.target.value || null))}
      className="field cursor-target h-8 w-full min-w-0 text-[16px] sm:w-52 sm:text-sm pointer-coarse:h-11"
    >
      <option value="">Ungrouped</option>
      {groups.map(g => <option key={g} value={g}>{g}</option>)}
      <option value={NEW}>New group…</option>
    </select>
  );
}
