// Detail of one skill: when to use, how to use, the rendered SKILL.md. A 420px column on wide screens, a full-screen sheet below that (same pattern as the chat side panel).
import { Check, Copy, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Prose } from "../chat/Transcript";
import { useCopy } from "../chat/MessageActions";
import { api } from "../lib/api";
import { errText } from "../lib/util";
import { GroupSelect, Switch } from "./controls";
import type { Skill } from "./types";

/** Below this width the panel is a sheet. Keep in step with the `min-[1100px]` classes. */
const WIDE = "(min-width: 1100px)";

const seg = (on: boolean) => `ghost cursor-target h-9 px-3 pointer-coarse:h-11 ${on ? "text-fg" : "text-muted"}`;

function Doc({ name }: { name: string }) {
  const [doc, setDoc] = useState<{ text: string } | { error: string } | null>(null);
  useEffect(() => {
    let stale = false;
    api.skillDoc(name).then(
      text => !stale && setDoc({ text }),
      e => !stale && setDoc({ error: errText(e) }),
    );
    return () => {
      stale = true;
    };
  }, [name]);

  if (!doc) return <p className="t-meta">Loading…</p>;
  if ("error" in doc) return <p role="alert" className="t-meta text-err">{doc.error}</p>;
  return <Prose text={doc.text} />;
}

type Props = {
  skill: Skill;
  groups: string[];
  note: string;
  onClose: () => void;
  onEnabled: (on: boolean) => void;
  onManual: (manual: boolean) => void;
  onGroup: (group: string | null) => void;
};

/** Render with `key={skill.name}` so the document and focus reset per skill. */
export function SkillDetail({ skill, groups, note, onClose, onEnabled, onManual, onGroup }: Props) {
  const [copied, copy] = useCopy();
  const close = useRef<HTMLButtonElement>(null);
  const command = `/skill:${skill.name}`;

  useEffect(() => {
    if (!window.matchMedia(WIDE).matches) close.current?.focus(); // a sheet covers the page: move focus into it
  }, []);

  return (
    <aside
      aria-label={`Skill ${skill.name}`}
      onKeyDown={e => e.key === "Escape" && !window.matchMedia(WIDE).matches && onClose()}
      className="fixed inset-x-0 bottom-[var(--tabbar-h,0px)] top-[calc(var(--header-h,60px)+env(safe-area-inset-top))] z-[1300] flex flex-col bg-bg min-[1100px]:static min-[1100px]:inset-auto min-[1100px]:z-auto min-[1100px]:w-[420px] min-[1100px]:shrink-0 min-[1100px]:border-l min-[1100px]:border-line min-[1100px]:bg-bg/60"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line py-2 pr-2 pl-4">
        <h2 className="t-section min-w-0 flex-1 truncate font-mono" title={skill.name}>{skill.name}</h2>
        <button ref={close} type="button" aria-label="Close skill details" onClick={onClose} className="ghost cursor-target grid h-8 w-8 shrink-0 place-items-center hover:text-fg pointer-coarse:h-11 pointer-coarse:w-11">
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <section aria-label="State" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <span className="t-body">{skill.enabled ? "On" : "Off"}</span>
            <Switch on={skill.enabled} label={`Enable ${skill.name}`} onChange={onEnabled} />
          </div>
          <div className="flex flex-col gap-1">
            <span className="t-meta">Group</span>
            <GroupSelect value={skill.group} groups={groups} label={`Group of ${skill.name}`} onChange={onGroup} />
          </div>
          <p className="t-meta">{note}</p>
        </section>

        <section aria-label="When to use" className="flex flex-col gap-2">
          <div className="eyebrow">When to use</div>
          <p className="t-body select-text">{skill.description || "This skill has no description."}</p>
        </section>

        <section aria-label="How to use" className="flex flex-col gap-3">
          <div className="eyebrow">How to use</div>
          <div className="flex items-center gap-2">
            <code title={command} className="t-body min-w-0 flex-1 truncate border border-line bg-bg px-2 py-1.5 font-mono select-text">{command}</code>
            <button type="button" onClick={() => copy(command)} className="ghost cursor-target inline-flex h-9 shrink-0 items-center gap-1.5 px-3 pointer-coarse:h-11">
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <div role="group" aria-label="Mode" className="flex gap-2">
            <button type="button" aria-pressed={!skill.manual} onClick={() => onManual(false)} className={seg(!skill.manual)}>Auto</button>
            <button type="button" aria-pressed={skill.manual} onClick={() => onManual(true)} className={seg(skill.manual)}>Manual</button>
          </div>
          <p className="t-meta">
            {skill.manual
              ? `Manual: hidden from the skill list the model sees. It runs only when you type ${command}.`
              : `Auto: listed in the model's skill catalog, so it can load this skill when a request matches "When to use". You can also type ${command}.`}
          </p>
          {skill.enabled ? null : <p className="t-meta text-warn">This skill is off: omp does not load it, so {command} will not work in new sessions until you switch it on.</p>}
        </section>

        <section aria-label="Source" className="flex min-w-0 flex-col gap-1">
          <div className="eyebrow">File</div>
          <span className="t-meta break-all select-text">{skill.path}</span>
        </section>

        <section aria-label="SKILL.md" className="flex min-w-0 flex-col gap-2">
          <div className="eyebrow">SKILL.md</div>
          <Doc name={skill.name} />
        </section>
      </div>
    </aside>
  );
}
