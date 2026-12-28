// Home card "Coding window": a Google Calendar style planner. Google events and Anvil's coding blocks share one time grid;
// drag to create, move and resize (15 minute snap). Moving or resizing a coding block pins it (server/coding.ts).
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Pin, PinOff } from "lucide-react";
import { ActionDialog, type Action } from "../calendar/ActionDialog";
import { JoinButton } from "../calendar/CalendarView";
import { calendar, useCalendar } from "../calendar/data";
import { BLOCK_MARKER, hm, localIso, span } from "../calendar/lib";
import type { Pending } from "../calendar/types";
import { api } from "../lib/api";
import { go } from "../lib/nav";
import { toast } from "../lib/toast";
import { refreshPolled, usePolled } from "../lib/polled";
import { errText } from "../lib/util";
import { Modal } from "../library/Panels";
import RubberSegment from "../components/reactbits/RubberSegment/RubberSegment";
import { usePalette } from "../shell/colors";
import { addDays, buildItems, daysFrom, startOfDay, VIEWS, withEdits, type Item, type Seg, type View } from "./grid";
import { TimeGrid } from "./TimeGrid";
import type { CodingStatus } from "./types";

const SPAN_DAYS = 14;
const VIEW_LABEL: Record<View, string> = { day: "Day", "3days": "3 days", week: "Week" };
const ghost = "ghost cursor-target flex h-8 items-center justify-center gap-1.5 px-2.5 pointer-coarse:h-11 pointer-coarse:min-w-11";
const dayText = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const weekday = (ms: number) => new Date(ms).toLocaleDateString("en-US", { weekday: "short" });
const iso = (ms: number) => localIso(new Date(ms));

type Ask = { pending: Pending; decide: (ok: boolean) => void };

function Approval({ pending, onDecide }: { pending: Pending; onDecide: (ok: boolean) => void }) {
  return (
    <Modal title="Google asks for approval" onClose={() => onDecide(false)}>
      <div className="flex flex-col gap-3">
        <p className="t-row m-0 border border-line p-3 break-words">{pending.prompt}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="ghost cursor-target h-9 px-4 pointer-coarse:h-11" onClick={() => onDecide(false)}>
            Don't allow
          </button>
          <button type="button" className="cta cursor-target h-9 px-4 pointer-coarse:h-11" onClick={() => onDecide(true)}>
            Allow once
          </button>
        </div>
      </div>
    </Modal>
  );
}

type DetailsProps = { item: Item; onClose: () => void; onAct: (a: Action) => void; onPin: () => void; onUnpin: () => void };

function Details({ item, onClose, onAct, onPin, onUnpin }: DetailsProps) {
  const e = item.event;
  const when = item.allDay ? `${weekday(item.start)}, ${dayText(item.start)} · all day` : `${weekday(item.start)}, ${dayText(item.start)} · ${span(new Date(item.start), new Date(item.end))}`;
  const note = item.pinned
    ? "Pinned: Anvil plans the other blocks around it."
    : item.planned
      ? "Planned by Anvil and not on your calendar yet. Pin it to put it there and keep it."
      : "Planned by Anvil. Moving or resizing it pins it.";
  const description = e?.description && e.description !== BLOCK_MARKER ? e.description : undefined;
  return (
    <Modal title={item.coding ? "Coding window" : item.title} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {item.coding ? <p className="t-row m-0 break-words">{item.title}</p> : null}
        <p className="t-meta m-0">{when}</p>
        {item.coding ? <p className="t-body m-0">{note}</p> : null}
        {e && !item.coding && e.location && !/^https?:\/\//i.test(e.location) ? <p className="t-meta m-0 break-words">{e.location}</p> : null}
        {e && !item.coding && e.guests > 0 ? <p className="t-meta m-0">{e.guests} guest{e.guests === 1 ? "" : "s"}</p> : null}
        {description ? <p className="t-body m-0 max-h-40 overflow-y-auto break-words whitespace-pre-wrap">{description}</p> : null}
        <div className="flex flex-wrap gap-2">
          {e?.meet ? <JoinButton meet={e.meet} /> : null}
          {item.coding && item.editable ? (
            item.pinned && item.id ? (
              <button type="button" className={ghost} onClick={onUnpin}>
                <PinOff size={13} aria-hidden="true" /> Unpin
              </button>
            ) : (
              <button type="button" className={ghost} onClick={onPin}>
                <Pin size={13} aria-hidden="true" /> Pin here
              </button>
            )
          ) : null}
          {e?.canRsvp
            ? (["accepted", "tentative", "declined"] as const).map((r) => (
                <button key={r} type="button" aria-pressed={e.selfResponse === r} disabled={e.selfResponse === r} className={ghost} onClick={() => onAct({ kind: "rsvp", e, response: r })}>
                  {r === "accepted" ? "Accept" : r === "tentative" ? "Maybe" : "Decline"}
                </button>
              ))
            : null}
          {e && !item.allDay ? (
            <button type="button" className={ghost} onClick={() => onAct({ kind: "move", e })}>
              Move
            </button>
          ) : null}
          {e ? (
            <button type="button" className={ghost} onClick={() => onAct({ kind: "delete", e })}>
              Delete
            </button>
          ) : null}
          {e?.htmlLink ? (
            <a href={e.htmlLink} target="_blank" rel="noopener noreferrer" className={ghost}>
              <ExternalLink size={13} aria-hidden="true" /> Open in Google Calendar
            </a>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function Header({ status, notice, onSetup }: { status: CodingStatus | null; notice: string; onSetup?: () => void }) {
  const plan = status?.plan;
  const headline = plan ? (plan.resumeAt ? `All busy · resume ${hm(new Date(plan.resumeAt))}` : `${plan.usableNow.length} ready · ~${plan.budgetHours} h left today`) : "";
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="eyebrow m-0">Coding window</h2>
        {headline ? <span className="t-meta font-mono">{headline}</span> : null}
      </div>
      {plan?.expiring.length ? (
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-0.5 p-0" aria-label="Weekly leftover that expires soon">
          {plan.expiring.map((x) => (
            <li key={x.email} className="t-meta min-w-0 truncate font-mono" title={x.email}>
              <span className="text-faint">{x.email.split("@")[0]}</span> <span className={x.leftPct < 30 ? "text-warn" : "text-ok"}>{Math.round(x.leftPct)}%</span> weekly · resets {weekday(x.resetsAt)} {hm(new Date(x.resetsAt))}
            </li>
          ))}
        </ul>
      ) : null}
      {notice ? (
        <p role="status" className="t-meta m-0 break-words">
          {notice}
          {onSetup ? (
            <>
              {" "}
              <button type="button" className="cursor-target text-accent-soft underline pointer-coarse:min-h-11" onClick={onSetup}>
                Set up
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

/** Home card: the next days on one time grid, Google events and Anvil's coding blocks together. Takes no props. */
export function PlannerWidget() {
  const cal = useCalendar();
  const pal = usePalette();
  const { data, error } = cal;
  const [view, setView] = useState<View>(() => (matchMedia("(min-width: 640px)").matches ? "week" : "day"));
  const [anchor, setAnchor] = useState(() => startOfDay(Date.now()));
  const [now, setNow] = useState(() => Date.now());
  const [edits, setEdits] = useState<ReadonlyMap<string, Seg>>(new Map());
  const [drafts, setDrafts] = useState<readonly Item[]>([]);
  const [open, setOpen] = useState<Item | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);

  const status = usePolled(api.coding).data;
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const ok = data?.state === "ok";
  const items = [...withEdits(buildItems(ok ? data.events : [], status?.plan?.blocks ?? [], status?.pinned ?? [], ok), edits), ...drafts];

  const today = startOfDay(now);
  const n = VIEWS[view];
  const first = Math.min(Math.max(anchor, today), addDays(today, SPAN_DAYS - n));
  const days = daysFrom(first, n);
  const step = (dir: -1 | 1) => setAnchor(addDays(first, dir * n));
  const range = n === 1 ? `${weekday(first)}, ${dayText(first)}` : `${dayText(first)} \u2013 ${dayText(days[n - 1] ?? first)}`;

  const settle = () => Promise.all([cal.refresh(), refreshPolled(api.coding)]);

  /** A write came back "pending": wait for the user to allow or refuse it. */
  const approve = (pending: Pending) => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    setAsk({ pending, decide: resolve });
    return promise;
  };
  const decide = async (a: Ask, allow: boolean) => {
    setAsk(null);
    try {
      const r = await calendar.answer(a.pending.id, allow ? "ALLOW_ONCE" : "DENY_ONCE");
      a.decide(allow && !("pending" in r));
    } catch (e) {
      if (allow) toast({ title: "Approval failed", description: errText(e), tone: "error" });
      a.decide(false);
    }
  };

  const change = async (item: Item, to: Seg) => {
    setEdits((m) => new Map(m).set(item.key, to));
    try {
      if (item.coding) {
        const b = item.block;
        await api.pinBlock({ ...(item.id && { eventId: item.id }), title: item.title, start: to.start, end: to.end, ...(b && { email: b.email, model: b.model, kind: b.kind }) });
      } else if (item.id) {
        const r = await calendar.update(item.id, { start: iso(to.start), end: iso(to.end), notify: false });
        if ("pending" in r && !(await approve(r.pending))) return;
      }
      await settle();
    } catch (e) {
      toast({ title: item.coding ? "Could not pin the block" : "Could not move the event", description: errText(e), tone: "error" });
    } finally {
      setEdits((m) => {
        const next = new Map(m);
        next.delete(item.key);
        return next;
      });
    }
  };

  const create = async (seg: Seg, title: string, meet: boolean) => {
    const draft: Item = { key: `d:${seg.start}|${title}`, title, ...seg, allDay: false, coding: false, pinned: false, planned: false, editable: false, declined: false };
    setDrafts((d) => [...d, draft]);
    try {
      const r = await calendar.create({ title, start: iso(seg.start), end: iso(seg.end), meet });
      if ("pending" in r && !(await approve(r.pending))) return;
      toast({ title: "Event created", tone: "success", duration: 3000 });
      await settle();
    } catch (e) {
      toast({ title: "Could not create the event", description: errText(e), tone: "error" });
    } finally {
      setDrafts((d) => d.filter((x) => x.key !== draft.key));
    }
  };

  const unpin = async (item: Item) => {
    setOpen(null);
    if (!item.id) return;
    try {
      await api.unpinBlock(item.id);
      await settle();
    } catch (e) {
      toast({ title: "Could not unpin the block", description: errText(e), tone: "error" });
    }
  };

  const notice =
    data?.state === "signed-out"
      ? "Google Calendar is signed out, so only Anvil's plan shows."
      : data && data.state !== "ok"
        ? (data.message ?? "Google Calendar is unavailable.")
        : error
          ? error
          : status && status.calendar === "error"
            ? (status.message ?? "Calendar sync failed.")
            : !data
              ? "Loading calendar\u2026"
              : "";

  return (
    <section className="glass flex h-[70svh] min-h-[26rem] min-w-0 flex-col sm:h-[640px]" aria-label="Coding window">
      <div className="flex flex-col gap-2 p-4 pb-2 sm:p-5 sm:pb-2">
        <Header status={status} notice={notice} onSetup={data?.state === "signed-out" ? () => go({ kind: "calendar" }) : undefined} />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Previous" disabled={first <= today} className={ghost} onClick={() => step(-1)}>
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            <button type="button" aria-label="Next" disabled={addDays(first, n) >= addDays(today, SPAN_DAYS)} className={ghost} onClick={() => step(1)}>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
            <button type="button" className={ghost} onClick={() => setAnchor(today)}>
              Today
            </button>
            <span className="t-row ml-2 font-mono text-[13px]">{range}</span>
          </div>
          <RubberSegment
            aria-label="View"
            size="sm"
            items={(Object.keys(VIEWS) as View[]).map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
            value={view}
            onChange={(v) => setView(v as View)}
            radius={0}
            trackColor={pal.bg}
            thumbColor={pal.glide.accentColor}
            textColor={pal.glide.textColor}
            activeTextColor={pal.checkInk}
          />
        </div>
      </div>
      <TimeGrid days={days} items={items} now={now} readOnly={!ok} onOpen={setOpen} onChange={(i, to) => void change(i, to)} onCreate={(s, t, m) => void create(s, t, m)} />
      {open ? (
        <Details
          item={open}
          onClose={() => setOpen(null)}
          onAct={(a) => {
            setOpen(null);
            setAction(a);
          }}
          onPin={() => {
            setOpen(null);
            void change(open, { start: open.start, end: open.end });
          }}
          onUnpin={() => void unpin(open)}
        />
      ) : null}
      {action ? (
        <ActionDialog
          action={action}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            void settle();
          }}
        />
      ) : null}
      {ask ? <Approval pending={ask.pending} onDecide={(allow) => void decide(ask, allow)} /> : null}
    </section>
  );
}
