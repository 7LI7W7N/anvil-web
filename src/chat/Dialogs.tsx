import { useEffect, useRef, useState, type FormEvent } from "react";
import { actionLabel, isDoneRow, nextToggle, sendUi, splitPrompt, type AskQuestion, type Dialog } from "../lib/live";

const btn = "cursor-target inline-flex h-9 items-center justify-center px-4 outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover pointer-coarse:h-11 pointer-coarse:min-w-11";
const primary = `${btn} cta`;
const ghost = `${btn} ghost`;

type Sel = Extract<Dialog, { method: "select" }>;
type Text = Extract<Dialog, { method: "input" | "editor" }>;

const OTHER = "Other (type your own)";
const markable = (d: Sel) => d.markable ?? d.options.length;

/** Fields from omp's `ask` form get the question layout: always while an ask tool call runs (`asking`), else by frame shape (marker select, prompt-style editor, multi-line title). */
const promptText = (d: Dialog, asking = false) => (d.method === "input" || d.method === "editor") && (asking || d.title.includes("\n") || (d.method === "editor" && d.promptStyle === true));
const askStyle = (d: Dialog, asking = false) => (d.method === "select" && (asking || d.marker !== undefined)) || promptText(d, asking);

/**
 * Checkbox target being applied to omp, one toggle per round-trip (omp re-sends the field after every toggle). Per session key;
 * `field` is the question text so a frame from another field is never auto-answered. `skip` = "Other" already sent (omp is
 * asking for its custom text, and its row may not show as checked afterwards).
 */
const toggling = new Map<string, { target: Set<string>; field: string; skip?: string }>();

/** Start applying `target` to a checkbox frame: send the first differing label, or Done when nothing differs. */
function finish(k: string, d: Sel, target: Set<string>) {
  const value = nextToggle(d.options, d.checked ?? [], target, markable(d));
  if (value === undefined) return;
  if (isDoneRow(value)) toggling.delete(k);
  else toggling.set(k, { target, field: splitPrompt(d.title).question, skip: value === OTHER ? OTHER : undefined });
  sendUi(k, { id: d.id, value });
}

const sameField = (st: { field: string }, d: Dialog): d is Sel => d.method === "select" && d.marker === "checkbox" && splitPrompt(d.title).question === st.field;

/** Pure read for render: the remembered target while this frame will be auto-answered. */
function savingTarget(k: string, d: Dialog) {
  const st = toggling.get(k);
  return st && sameField(st, d) && nextToggle(d.options, d.checked ?? [], st.target, markable(d), st.skip) !== undefined ? st.target : undefined;
}

/** Label to auto-reply for this frame, or undefined (interactive). Drops the remembered target when the frame is a different field. */
function autoAnswer(k: string, d: Dialog): string | undefined {
  const st = toggling.get(k);
  if (!st) return undefined;
  if (sameField(st, d)) {
    const value = nextToggle(d.options, d.checked ?? [], st.target, markable(d), st.skip);
    if (value === undefined || isDoneRow(value)) toggling.delete(k);
    else if (value === OTHER) st.skip = OTHER;
    return value;
  }
  if (!(st.skip && (d.method === "input" || d.method === "editor"))) toggling.delete(k);
  return undefined;
}

/** Renders the oldest pending extension_ui_request as a card at the end of the transcript, so the chat above stays readable. Esc / Cancel replies `{cancelled:true}`. */
export function DialogHost({ sessionKey, dialogs, asking = false }: { sessionKey: string; dialogs: readonly Dialog[]; asking?: boolean }) {
  const d = dialogs[0];
  // Between two fields of one ask form `dialogs` is briefly empty: keep showing the last field (disabled) so the modal does not flicker.
  const [held, setHeld] = useState<Dialog | null>(null);
  const cur = d ?? held;
  const ref = useRef<HTMLElement>(null);
  const answered = useRef<string>(undefined);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled]), button:not([disabled])")?.focus({ preventScroll: true });
  }, [d?.id]);
  useEffect(() => {
    if (!d) return;
    setHeld(askStyle(d, asking) ? d : null);
    if (answered.current === d.id) return;
    const value = autoAnswer(sessionKey, d);
    if (value === undefined) return;
    answered.current = d.id;
    sendUi(sessionKey, { id: d.id, value });
  }, [sessionKey, d, asking]);
  useEffect(() => {
    if (d || !held) return;
    const t = setTimeout(() => setHeld(null), 400);
    return () => clearTimeout(t);
  }, [d, held]);
  if (!cur) return null;
  const cancel = () => {
    toggling.delete(sessionKey);
    setHeld(null);
    if (d) sendUi(sessionKey, { id: d.id, cancelled: true });
  };
  const title = cur.method === "ask" || askStyle(cur, asking) ? "Question" : cur.title;
  return (
    <section
      ref={ref}
      aria-labelledby="chat-dialog-title"
      onKeyDown={e => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        cancel();
      }}
      className="glass mt-4 w-full overflow-hidden border border-accent/50 bg-surface text-fg"
    >
      <div className="flex max-h-[60dvh] flex-col">
        <h2 id="chat-dialog-title" className="shrink-0 border-b border-line t-section px-4 py-3 break-words">
          {title}
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <fieldset key={cur.id} disabled={!d} className="contents">
            {cur.method === "select" && (cur.marker || asking) ? <MarkedBody d={cur} k={sessionKey} cancel={cancel} saving={d ? savingTarget(sessionKey, d) : undefined} /> : null}
            {cur.method === "select" && !cur.marker && !asking ? <SelectBody d={cur} k={sessionKey} cancel={cancel} /> : null}
            {cur.method === "confirm" ? <ConfirmBody d={cur} k={sessionKey} /> : null}
            {(cur.method === "input" || cur.method === "editor") && promptText(cur, asking) ? <PromptBody d={cur} k={sessionKey} cancel={cancel} /> : null}
            {cur.method === "input" && !promptText(cur, asking) ? <TextBody k={sessionKey} id={cur.id} placeholder={cur.placeholder} cancel={cancel} /> : null}
            {cur.method === "editor" && !promptText(cur, asking) ? <TextBody k={sessionKey} id={cur.id} initial={cur.prefill} multiline cancel={cancel} /> : null}
            {cur.method === "ask" ? <AskBody d={cur} k={sessionKey} cancel={cancel} /> : null}
          </fieldset>
        </div>
      </div>
    </section>
  );
}

function Context({ blocks }: { blocks: string[] }) {
  return blocks.map((b, i) => {
    const lines = b.split("\n");
    return lines.every(l => l.startsWith("- ")) ? (
      <ul key={i} className="t-body list-disc pl-5 break-words">
        {lines.map((l, j) => (
          <li key={j}>{l.slice(2)}</li>
        ))}
      </ul>
    ) : (
      <p key={i} className="t-body whitespace-pre-wrap break-words">
        {b}
      </p>
    );
  });
}

/** One field of omp's ask form: radio = pick one, checkbox = pick many (applied via `toggling` when Done is pressed). */
function MarkedBody({ d, k, cancel, saving }: Body<Sel> & { saving?: Set<string> }) {
  const checkbox = d.marker === "checkbox";
  const m = markable(d);
  const { context, question } = splitPrompt(d.title);
  const [radio, setRadio] = useState(d.initialIndex !== undefined && d.initialIndex < m ? d.initialIndex : undefined);
  const [target, setTarget] = useState<Set<string>>(() => saving ?? new Set((d.checked ?? []).flatMap(i => d.options[i] ?? [])));
  const trailing = d.options.slice(m);
  const doneRow = trailing.find(isDoneRow);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (checkbox) finish(k, d, target);
    else if (radio !== undefined) sendUi(k, { id: d.id, value: d.options[radio] });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Context blocks={context} />
      <fieldset disabled={saving !== undefined} className="min-w-0 border-0 p-0">
        <legend className="mb-2 w-full">
          <span className="t-row block break-words">{question}</span>
        </legend>
        <div className={`flex flex-col gap-1.5 ${saving ? "opacity-60" : ""}`}>
          {d.options.slice(0, m).map((o, i) => {
            const on = checkbox ? target.has(o) : radio === i;
            const change = () => (checkbox ? setTarget(t => (t.delete(o) ? new Set(t) : new Set(t).add(o))) : setRadio(i));
            return (
              <label key={i} className={`cursor-target flex cursor-pointer items-start gap-2.5 border px-3 py-2 pointer-coarse:min-h-11 ${on ? "border-accent bg-accent/10" : "border-line bg-raised"}`}>
                <input type={checkbox ? "checkbox" : "radio"} name={d.id} checked={on} onChange={change} autoFocus={i === (radio ?? 0)} className="mt-1 accent-accent" />
                <span className="t-body min-w-0">
                  <span className="break-words">{o}</span>
                  {d.details[i] ? <span className="t-meta mt-0.5 block break-words">{d.details[i]}</span> : null}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {saving ? <span className="t-meta mr-auto">Saving…</span> : null}
        <button type="button" className={ghost} onClick={cancel}>
          Cancel
        </button>
        {trailing
          .filter(o => o !== doneRow)
          .map(o => (
            <button key={o} type="button" disabled={saving !== undefined} className={ghost} onClick={() => sendUi(k, { id: d.id, value: o })}>
              {actionLabel(o)}
            </button>
          ))}
        {checkbox ? (
          <button type="submit" disabled={saving !== undefined || (!doneRow && target.size === 0)} className={primary}>
            {doneRow ? actionLabel(doneRow) : target.size ? "Done selecting" : "Select at least one"}
          </button>
        ) : (
          <button type="submit" disabled={radio === undefined} className={primary}>
            Next
          </button>
        )}
      </div>
    </form>
  );
}

/** Free-text field of omp's ask form: context + question, then an input (single line) or a 4-row textarea. */
function PromptBody({ d, k, cancel }: Body<Text>) {
  const { context, question } = splitPrompt(d.title);
  const [v, setV] = useState(d.method === "editor" ? (d.prefill ?? "") : "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    sendUi(k, { id: d.id, value: v });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Context blocks={context} />
      <label className="flex flex-col gap-2">
        <span className="t-row block break-words">{question}</span>
        {d.method === "editor" ? (
          <textarea
            autoFocus
            value={v}
            rows={4}
            onChange={e => setV(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            className="field h-auto min-h-28 w-full resize-y border border-line bg-bg p-3 text-[16px] sm:text-sm"
          />
        ) : (
          <input autoFocus value={v} placeholder={d.placeholder} onChange={e => setV(e.target.value)} className="field w-full border border-line bg-bg px-3 text-[16px] sm:text-sm" />
        )}
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" className={ghost} onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className={primary}>
          Next
        </button>
      </div>
    </form>
  );
}

type Body<T extends Dialog> = { d: T; k: string; cancel: () => void };

function SelectBody({ d, k, cancel }: Body<Sel>) {
  return (
    <div className="flex flex-col gap-2">
      {d.options.map((o, i) => (
        <button key={i} type="button" autoFocus={i === 0} onClick={() => sendUi(k, { id: d.id, value: o })} className="ghost cursor-target px-3 py-2.5 text-left text-fg outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-hover">
          <span className="t-row block break-words">{o}</span>
          {d.details[i] ? <span className="t-meta mt-0.5 block break-words">{d.details[i]}</span> : null}
        </button>
      ))}
      <button type="button" className={`${ghost} mt-1 self-end`} onClick={cancel}>
        Cancel
      </button>
    </div>
  );
}

function ConfirmBody({ d, k }: Omit<Body<Extract<Dialog, { method: "confirm" }>>, "cancel">) {
  return (
    <div className="flex flex-col gap-4">
      {d.message ? <p className="t-body whitespace-pre-wrap break-words">{d.message}</p> : null}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghost} onClick={() => sendUi(k, { id: d.id, confirmed: false })}>
          No
        </button>
        <button type="button" autoFocus className={primary} onClick={() => sendUi(k, { id: d.id, confirmed: true })}>
          Yes
        </button>
      </div>
    </div>
  );
}

function TextBody({ k, id, initial = "", placeholder, multiline, cancel }: { k: string; id: string; initial?: string; placeholder?: string; multiline?: boolean; cancel: () => void }) {
  const [v, setV] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    sendUi(k, { id, value: v });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {multiline ? (
        <textarea autoFocus aria-label="Text" value={v} onChange={e => setV(e.target.value)} rows={10} className="field min-h-48 w-full resize-y border border-line bg-bg p-3 font-mono text-sm" />
      ) : (
        <input autoFocus aria-label="Answer" value={v} placeholder={placeholder} onChange={e => setV(e.target.value)} className="field w-full border border-line bg-bg px-3 text-[16px] sm:text-sm" />
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghost} onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className={primary}>
          Submit
        </button>
      </div>
    </form>
  );
}

// ask: per question — option picks (+ recommended preselected) and an always-present free-text "Other".
type Pick = { picked: string[]; other: string };

function initialPick(q: AskQuestion): Pick {
  const rec = !q.multi && q.recommended != null ? q.options[q.recommended]?.label : undefined;
  return { picked: rec ? [rec] : [], other: "" };
}

function AskBody({ d, k, cancel }: Body<Extract<Dialog, { method: "ask" }>>) {
  const [picks, setPicks] = useState<Pick[]>(() => d.questions.map(initialPick));
  const set = (i: number, fn: (p: Pick) => Pick) => setPicks(ps => ps.map((p, j) => (j === i ? fn(p) : p)));
  const complete = picks.every((p, i) => d.questions[i]?.multi || p.picked.length > 0 || p.other.trim());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!complete) return;
    const answers = d.questions.map((q, i) => {
      const p = picks[i] as Pick;
      const custom = p.other.trim();
      // Single-select: option XOR custom input. UI keeps them exclusive; custom wins if both somehow set.
      const selectedOptions = !q.multi && custom ? [] : p.picked;
      return custom ? { id: q.id, selectedOptions, customInput: custom } : { id: q.id, selectedOptions };
    });
    sendUi(k, { id: d.id, answers });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {d.questions.map((q, i) => {
        const p = picks[i] as Pick;
        return (
          <fieldset key={q.id} className="min-w-0 border-0 p-0">
            <legend className="mb-2 w-full">
              {q.header ? <span className="eyebrow mb-1 block text-accent-soft">{q.header}</span> : null}
              <span className="t-row block break-words">{q.question}</span>
            </legend>
            <div className="flex flex-col gap-1.5">
              {q.options.map((o, oi) => {
                const on = p.picked.includes(o.label);
                const toggle = () => set(i, cur => (q.multi ? { ...cur, picked: on ? cur.picked.filter(x => x !== o.label) : [...cur.picked, o.label] } : { picked: [o.label], other: "" }));
                return (
                  <label key={oi} className={`cursor-target flex cursor-pointer items-start gap-2.5 border px-3 py-2 pointer-coarse:min-h-11 ${on ? "border-accent bg-accent/10" : "border-line bg-raised"}`}>
                    <input type={q.multi ? "checkbox" : "radio"} name={`${d.id}-${q.id}`} checked={on} onChange={toggle} className="mt-1 accent-accent" />
                    <span className="t-body min-w-0">
                      <span className="break-words">{o.label}</span>
                      {q.recommended === oi ? <span className="ml-2 font-mono text-[11px] text-accent-soft">recommended</span> : null}
                      {o.description ? <span className="t-meta mt-0.5 block break-words">{o.description}</span> : null}
                      {on && o.preview ? <pre className="mt-1.5 max-h-40 overflow-auto border border-line bg-bg p-2 text-xs whitespace-pre-wrap">{o.preview}</pre> : null}
                    </span>
                  </label>
                );
              })}
              <label className="t-meta flex flex-col gap-1">
                Other
                <input
                  value={p.other}
                  placeholder="Type your own answer"
                  onChange={e => set(i, cur => ({ picked: q.multi ? cur.picked : [], other: e.target.value }))}
                  className="field w-full border border-line bg-bg px-3 text-[16px] text-fg sm:text-sm"
                />
              </label>
            </div>
          </fieldset>
        );
      })}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghost} onClick={cancel}>
          Cancel
        </button>
        <button type="submit" disabled={!complete} className={primary}>
          Send answers
        </button>
      </div>
    </form>
  );
}
