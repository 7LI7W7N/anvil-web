// Every calendar write goes through this dialog: it states exactly what will happen, then (rarely) relays gwscli's own approval prompt.
import { useState, type ReactNode } from "react";
import GlideSelect from "../components/reactbits/GlideSelect/GlideSelect";
import TimeWheel from "../components/reactbits/TimeWheel/TimeWheel";
import SpringCheck from "../components/reactbits/SpringCheck/SpringCheck";
import { haptic } from "../lib/haptics";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";
import { Modal } from "../library/Panels";
import { usePalette } from "../shell/colors";
import { calendar } from "./data";
import { at, dayKey, hm, hm24, localIso, span } from "./lib";
import type { Pending, Slim, WriteResult } from "./types";

export type Action = { kind: "new" } | { kind: "move"; e: Slim } | { kind: "delete"; e: Slim } | { kind: "rsvp"; e: Slim; response: "accepted" | "tentative" | "declined" };

const REPLY = { accepted: "Going", tentative: "Maybe", declined: "Declined" } as const;
const TITLES = { new: "New event", move: "Move event", delete: "Delete event", rsvp: "Reply to event" } as const;
const DURATIONS = [15, 30, 45, 60, 90, 120].map((m) => ({ value: String(m), label: m < 60 ? `${m} min` : `${m / 60} h` }));
const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const slot = (s: Date, e: Date) => `${day(s)}, ${span(s, e)}`;
const input = "field cursor-target w-full pointer-coarse:h-11";
const button = "cursor-target h-9 px-4 pointer-coarse:h-11";

/** The next 60 days (the skill handles anything further out), plus `keep` when a moved event sits outside them. */
function dayOptions(keep: string) {
  const now = new Date();
  const out = Array.from({ length: 60 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    return { value: dayKey(d), label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : day(d) };
  });
  if (keep && !out.some((o) => o.value === keep)) out.unshift({ value: keep, label: day(at(keep)) });
  return out;
}

/** Labelled picker; `.gs-scroll` caps long menus and lets them scroll. */
const pick = (label: string, control: ReactNode) => (
  <div className="gs-scroll flex flex-col gap-1">
    <span className="eyebrow">{label}</span>
    {control}
  </div>
);

/** The next half hour: a sensible default start for a quick event. */
function nextSlot(): Date {
  const d = new Date();
  d.setMinutes(Math.ceil((d.getMinutes() + 1) / 30) * 30, 0, 0);
  return d;
}

export function ActionDialog({ action, onClose, onDone }: { action: Action; onClose: () => void; onDone: () => void }) {
  const e = action.kind === "new" ? undefined : action.e;
  const pal = usePalette();
  const glide = { ...pal.glide, radius: 0, size: matchMedia("(pointer: coarse)").matches ? "lg" : "md", showTags: false } as const;
  const wheel = { format: "12h", minuteStep: 15, width: 168, rowHeight: matchMedia("(pointer: coarse)").matches ? 44 : 32, visibleRows: 3, fontSize: 16, radius: 0, surfaceColor: pal.bg, selectionColor: pal.highlight, inkColor: pal.glide.textColor } as const;
  const checkProps = { boxSize: 18, boxRadius: 0, fontSize: 13, strike: "none", doneOpacity: 1, color: pal.glide.textColor, fillColor: pal.accent, checkColor: pal.checkInk } as const;
  const from = action.kind === "new" ? nextSlot() : action.kind === "move" ? at(action.e.start) : undefined;
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [date, setDate] = useState(from ? dayKey(from) : "");
  const [time, setTime] = useState(from ? hm24(from) : "");
  const [mins, setMins] = useState(30);
  const [meet, setMeet] = useState(false);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);

  const start = date && time ? new Date(`${date}T${time}`) : undefined;
  const length = e ? at(e.end).getTime() - at(e.start).getTime() : mins * 60_000;
  const end = start && !Number.isNaN(start.getTime()) ? new Date(start.getTime() + length) : undefined;
  const guests = e?.guests ?? 0;
  const ready = action.kind === "new" ? !!end && title.trim().length > 0 : action.kind === "move" ? !!end && start?.getTime() !== at(action.e.start).getTime() : true;

  const what = (() => {
    switch (action.kind) {
      case "new":
        return end && start ? `Create \u201c${title.trim() || "\u2026"}\u201d on ${slot(start, end)}${meet ? " with a Google Meet link" : ""}. Nobody is invited.` : "Pick a date and time.";
      case "move":
        return end && start ? `Move \u201c${action.e.title}\u201d from ${slot(at(action.e.start), at(action.e.end))} to ${slot(start, end)}.` : "Pick a date and time.";
      case "delete":
        return `Delete \u201c${action.e.title}\u201d (${action.e.allDay ? day(at(action.e.start)) : slot(at(action.e.start), at(action.e.end))}).${action.e.recurring ? " Only this occurrence is removed." : ""} This cannot be undone.`;
      case "rsvp":
        return `Reply \u201c${REPLY[action.response]}\u201d to \u201c${action.e.title}\u201d.`;
    }
  })();

  const finish = () => {
    toast({ title: action.kind === "new" ? "Event created" : action.kind === "move" ? "Event moved" : action.kind === "delete" ? "Event deleted" : "Reply sent", tone: "success", duration: 3000 });
    onDone();
  };
  const settle = (r: WriteResult) => ("pending" in r ? setPending(r.pending) : finish());

  const submit = async () => {
    if (action.kind !== "delete" && action.kind !== "rsvp" && !end) return;
    setBusy(true);
    setErr("");
    const n = guests > 0 && notify;
    try {
      settle(
        await (action.kind === "new"
          ? calendar.create({ title: title.trim(), start: localIso(start as Date), end: localIso(end as Date), meet, ...(desc.trim() && { description: desc.trim() }) })
          : action.kind === "move"
            ? calendar.update(action.e.id, { start: localIso(start as Date), end: localIso(end as Date), notify: n })
            : action.kind === "delete"
              ? calendar.remove(action.e.id, n)
              : calendar.rsvp(action.e.id, action.response, n)),
      );
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };

  const decide = async (choice: "ALLOW_ONCE" | "DENY_ONCE") => {
    if (!pending) return;
    setBusy(true);
    try {
      settle(await calendar.answer(pending.id, choice));
    } catch (x) {
      haptic("warn");
      setPending(null);
      if (choice === "DENY_ONCE") onClose();
      else setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (pending) void calendar.answer(pending.id, "DENY_ONCE").catch(() => undefined);
    onClose();
  };

  return (
    <Modal title={TITLES[action.kind]} onClose={close}>
      {pending ? (
        <div className="flex flex-col gap-3">
          <p className="t-body m-0">Google Workspace asks:</p>
          <p className="t-row m-0 border border-line p-3 break-words">{pending.prompt}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} className={`ghost ${button}`} onClick={() => void decide("DENY_ONCE")}>
              Don't allow
            </button>
            <button type="button" disabled={busy} className={`cta ${button}`} onClick={() => void decide("ALLOW_ONCE")}>
              Allow once
            </button>
          </div>
          {err ? <p role="alert" className="t-meta m-0 break-words text-err">{err}</p> : null}
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (ready) void submit();
          }}
        >
          {action.kind === "new" ? (
            <>
              <input autoFocus aria-label="Title" placeholder="Title" maxLength={200} value={title} onChange={(x) => setTitle(x.target.value)} className={input} />
              <textarea aria-label="Description" placeholder="Description (optional)" maxLength={5000} rows={2} value={desc} onChange={(x) => setDesc(x.target.value)} className="field cursor-target h-auto w-full resize-y py-2" />
            </>
          ) : null}
          {action.kind === "new" || action.kind === "move" ? (
            <div className="flex flex-wrap gap-3">
              {pick("Date", <GlideSelect {...glide} ariaLabel="Date" menuWidth={180} value={date} options={dayOptions(date)} onChange={setDate} />)}
              {pick("Start", <TimeWheel {...wheel} ariaLabel="Start time" value={time} onChange={setTime} />)}
              {action.kind === "new" ? pick("Duration", <GlideSelect {...glide} ariaLabel="Duration" menuWidth={110} value={String(mins)} options={DURATIONS} onChange={(v) => setMins(Number(v))} />) : null}
            </div>
          ) : null}
          {action.kind === "new" ? <SpringCheck {...checkProps} label="Add Google Meet link" checked={meet} onChange={setMeet} /> : null}
          <p className="t-body m-0 break-words">{what}</p>
          {guests > 0 ? <SpringCheck {...checkProps} label={action.kind === "rsvp" ? "Email the organizer" : `Email guests (${guests})`} checked={notify} onChange={setNotify} /> : null}
          {err ? <p role="alert" className="t-meta m-0 break-words text-err">{err}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={`ghost ${button}`} onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !ready} className={`cta ${button}`}>
              {busy ? "Working\u2026" : action.kind === "new" ? "Create" : action.kind === "move" ? "Move" : action.kind === "delete" ? "Delete" : "Send reply"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
