// Skills page: every skill omp loads from skills.customDirectories, with on/off, auto/manual and a user group each.
import { ArrowDownAZ, ArrowUpAZ } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";
import { useMedia } from "../shell/prefs";
import RubberSegment from "../components/reactbits/RubberSegment/RubberSegment";
import { Description, RowGroup, Switch } from "./controls";
import { SkillDetail } from "./SkillDetail";
import type { Skill, SkillsState } from "./types";

type Filter = "all" | "on" | "off" | "manual";
const FILTERS: readonly [Filter, string][] = [["all", "All"], ["on", "On"], ["off", "Off"], ["manual", "Manual"]];
const keep: Record<Filter, (s: Skill) => boolean> = { all: () => true, on: s => s.enabled, off: s => !s.enabled, manual: s => s.manual };

const groupNames = (skills: Skill[]) => [...new Set(skills.flatMap(s => (s.group ? [s.group] : [])))].sort((a, b) => a.localeCompare(b));

function Row({ skill, groups, selected, onSelect, onEnabled, onGroup }: { skill: Skill; groups: string[]; selected: boolean; onSelect: () => void; onEnabled: (on: boolean) => void; onGroup: (g: string | null) => void }) {
  return (
    <li className={`flex min-w-0 flex-col gap-2 pointer-coarse:gap-0 pointer-coarse:pt-0 border-t border-line p-3 first:border-t-0 sm:px-4 min-[3000px]:nth-[-n+2]:border-t-0 min-[3000px]:even:border-l ${selected ? "bg-raised" : ""}`}>
      <div className="flex items-center gap-3">
        <button type="button" aria-pressed={selected} onClick={onSelect} className="cursor-target flex min-h-8 min-w-0 flex-1 items-center gap-2 text-left pointer-coarse:min-h-11">
          <span className={`t-row min-w-0 truncate font-mono ${skill.enabled ? "" : "text-muted"}`}>{skill.name}</span>
          {skill.manual ? <span className="badge shrink-0">manual</span> : null}
        </button>
        <span className="hidden sm:block">
          <RowGroup value={skill.group} groups={groups} label={`Group of ${skill.name}`} onChange={onGroup} />
        </span>
        <Switch on={skill.enabled} label={`Enable ${skill.name}`} onChange={onEnabled} />
      </div>
      <Description text={skill.description} />
    </li>
  );
}

export function SkillsView() {
  const [st, setSt] = useState<SkillsState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const coarse = useMedia("(pointer: coarse)");
  const [filter, setFilter] = useState<Filter>("all");
  const [desc, setDesc] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = () => api.skills().then(setSt, e => setFailed(errText(e)));
  useEffect(() => void load(), []);

  /** Shows `value` at once; the server answers with the whole list, a failure puts the old value back and says why. */
  const change = <K extends "enabled" | "manual" | "group">(skill: Skill, key: K, value: Skill[K], send: () => Promise<SkillsState>, title: string) => {
    const before = skill[key];
    const set = (v: Skill[K]) => setSt(cur => cur && { ...cur, skills: cur.skills.map(s => (s.name === skill.name ? { ...s, [key]: v } : s)) });
    set(value);
    send().then(setSt, e => {
      set(before);
      toast({ title, description: errText(e), tone: "error" });
    });
  };
  const setEnabled = (s: Skill, on: boolean) => change(s, "enabled", on, () => api.setSkillEnabled(s.name, on), `Could not switch ${s.name} ${on ? "on" : "off"}`);
  const setManual = (s: Skill, manual: boolean) => change(s, "manual", manual, () => api.setSkillMode(s.name, manual ? "manual" : "auto"), `Could not change the mode of ${s.name}`);
  const setGroup = (s: Skill, group: string | null) => change(s, "group", group, () => api.setSkillGroup(s.name, group), `Could not move ${s.name}`);

  if (failed) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p role="alert" className="t-body text-err">Skills failed to load: {failed}</p>
        <button type="button" onClick={() => { setFailed(null); void load(); }} className="ghost cursor-target h-9 px-3 pointer-coarse:h-11">Retry</button>
      </div>
    );
  }
  if (!st) return <p className="t-body p-6 text-muted">Loading…</p>;

  const all = st.skills;
  const count = (f: Filter) => all.filter(keep[f]).length;
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter(s => keep[filter](s) && (!needle || `${s.name} ${s.description} ${s.group ?? ""}`.toLowerCase().includes(needle)))
    .sort((a, b) => a.name.localeCompare(b.name) * (desc ? -1 : 1));
  const groups = groupNames(all);
  const sections = [...groups.map(g => [g, shown.filter(s => s.group === g)] as const), ["", shown.filter(s => !s.group)] as const].filter(([, list]) => list.length);
  const selected = all.find(s => s.name === open);

  return (
    <div className="flex h-full min-h-0">
      <div data-smooth className="h-full min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-4 pt-6 pb-16 min-[968px]:px-8 min-[3000px]:max-w-[2000px]">
          <header className="flex flex-col gap-1">
            <span className="eyebrow">omp skills</span>
            <h1 className="t-title">Skills</h1>
            <p className="t-meta max-w-[80ch]">
              {all.length} skills · {count("on")} on · {count("off")} off · {count("manual")} manual. {st.restartNote}
            </p>
          </header>

          <div className="flex flex-wrap items-center gap-2">
            <input className="field h-9 min-w-0 flex-1 basis-48 text-[16px] sm:text-sm pointer-coarse:h-11" type="search" placeholder="Search name, description or group" aria-label="Search skills" value={q} onChange={e => setQ(e.target.value)} />
            <RubberSegment
              aria-label="Filter"
              items={FILTERS.map(([f, label]) => ({ value: f, label: <>{label} <span className="opacity-60">{count(f)}</span></> }))}
              value={filter}
              onChange={v => setFilter(v as Filter)}
              radius={0}
              size={coarse ? "lg" : "md"}
              inset={coarse ? 0 : 2}
              trackColor="var(--color-raised)"
              thumbColor="var(--color-hover)"
              textColor="var(--color-muted)"
              activeTextColor="var(--color-heading)"
              className="max-w-full"
            />
            <button type="button" aria-label={desc ? "Sorted Z to A, switch to A to Z" : "Sorted A to Z, switch to Z to A"} onClick={() => setDesc(d => !d)} className="ghost cursor-target inline-flex h-9 items-center gap-1.5 px-3 pointer-coarse:h-11">
              {desc ? <ArrowUpAZ size={14} aria-hidden="true" /> : <ArrowDownAZ size={14} aria-hidden="true" />}
              {desc ? "Z–A" : "A–Z"}
            </button>
          </div>

          {sections.length === 0 ? (
            <p className="t-body text-muted">{all.length ? "No skills match." : "No skills found. Add a directory to skills.customDirectories with omp config."}</p>
          ) : (
            sections.map(([group, list]) => (
              <section key={group || "ungrouped"} aria-label={group || "Ungrouped"} className="flex flex-col gap-2">
                {groups.length ? <div className="eyebrow">{group || "Ungrouped"} · {list.length}</div> : null}
                <ul className="glass flex flex-col min-[3000px]:grid min-[3000px]:grid-cols-2">
                  {list.map(s => (
                    <Row key={s.name} skill={s} groups={groups} selected={s.name === open} onSelect={() => setOpen(s.name === open ? null : s.name)} onEnabled={on => setEnabled(s, on)} onGroup={g => setGroup(s, g)} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>

      {selected ? (
        <SkillDetail key={selected.name} skill={selected} groups={groups} note={st.restartNote} onClose={() => setOpen(null)} onEnabled={on => setEnabled(selected, on)} onManual={m => setManual(selected, m)} onGroup={g => setGroup(selected, g)} />
      ) : null}
    </div>
  );
}
