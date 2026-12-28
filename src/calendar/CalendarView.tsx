import { useEffect, useState } from "react";
import { CalendarClock, CalendarDays, ChevronDown, ExternalLink, Plus, RefreshCw, Reply, Trash2, Video } from "lucide-react";
import { ActionDialog, type Action } from "./ActionDialog";
import { useCalendar } from "./data";
import { at, BLOCK_MARKER, dayKey, groupByDay, hm, range } from "./lib";
import type { Rsvp, Slim } from "./types";
import SwipeRow from "../components/reactbits/SwipeRow/SwipeRow";
import { usePalette } from "../shell/colors";

const ghost = "ghost cursor-target flex h-9 items-center gap-1.5 px-3 pointer-coarse:h-11";
const RSVP_TONE: Record<Rsvp, string> = { accepted: "text-ok", tentative: "text-accent-soft", declined: "text-err", needsAction: "text-muted" };
const RSVP_TEXT: Record<Rsvp, string> = { accepted: "Going", tentative: "Maybe", declined: "Declined", needsAction: "Invited" };

export function SetupSteps({ message }: { message?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="t-body m-0">Anvil reads your calendar through Google's official Workspace CLI. Sign in once on this PC:</p>
      <ol className="t-body m-0 list-decimal pl-5">
        <li>Open PowerShell.</li>
        <li>
          Run <code className="font-mono text-[13px]">gwscli auth login calendar</code> (it lives in <code className="font-mono text-[13px]">~/bin</code> if it is not on PATH).
        </li>
        <li>Open the link it prints, sign in with your Google Workspace account and allow access.</li>
        <li>Come back here and press Refresh.</li>
      </ol>
      {message ? <p className="t-meta m-0 break-words">{message}</p> : null}
    </div>
  );
}

function Chip({ r }: { r: Rsvp }) {
  return <span className={`badge px-1.5 text-xs ${RSVP_TONE[r]}`}>{RSVP_TEXT[r]}</span>;
}

export function JoinButton({ meet }: { meet: string }) {
  return (
    <a href={meet} target="_blank" rel="noopener noreferrer" className="cta cursor-target flex h-9 shrink-0 items-center gap-1.5 px-3 pointer-coarse:h-11">
      <Video size={14} aria-hidden="true" /> Join
    </a>
  );
}

function Details({ e, act }: { e: Slim; act: (a: Action) => void }) {
  return (
    <div className="flex flex-col gap-3 px-3 pb-3 sm:pl-28">
      {e.organizer && e.description !== BLOCK_MARKER ? <p className="t-meta m-0">Organizer: {e.organizer}</p> : null}
      {e.attendees.length ? (
        <ul aria-label="Attendees" tabIndex={0} className="m-0 flex max-h-60 list-none flex-col gap-1 overflow-y-auto p-0">
          {e.attendees.map((a) => (
            <li key={a.email} className="t-body flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 truncate">{a.self ? "You" : a.name}</span>
              <Chip r={a.response} />
            </li>
          ))}
        </ul>
      ) : null}
      {e.description && e.description !== BLOCK_MARKER ? <p className="t-body m-0 max-h-72 overflow-y-auto break-words whitespace-pre-wrap">{e.description}</p> : null}
      <div className="flex flex-wrap gap-2">
        {e.canRsvp
          ? (["accepted", "tentative", "declined"] as const).map((r) => (
              <button key={r} type="button" aria-pressed={e.selfResponse === r} disabled={e.selfResponse === r} className={ghost} onClick={() => act({ kind: "rsvp", e, response: r })}>
                {r === "accepted" ? "Accept" : r === "tentative" ? "Maybe" : "Decline"}
              </button>
            ))
          : null}
        {e.allDay ? null : (
          <button type="button" className={ghost} onClick={() => act({ kind: "move", e })}>
            Move
          </button>
        )}
        <button type="button" className={ghost} onClick={() => act({ kind: "delete", e })}>
          Delete
        </button>
        {e.htmlLink ? (
          <a href={e.htmlLink} target="_blank" rel="noopener noreferrer" className={ghost}>
            <ExternalLink size={13} aria-hidden="true" /> Open in Google Calendar
          </a>
        ) : null}
      </div>
    </div>
  );
}

function Row({ e, now, open, toggle, act }: { e: Slim; now: number; open: boolean; toggle: () => void; act: (a: Action) => void }) {
  const live = !e.allDay && at(e.start).getTime() <= now && now < at(e.end).getTime();
  const over = !e.allDay && at(e.end).getTime() <= now;
  const p = usePalette();
  const block = e.description === BLOCK_MARKER ? e.title.split(" · ") : null;
  const showChip = !block && !!e.selfResponse && e.canRsvp && e.selfResponse !== "accepted";
  const meta = block
    ? []
    : [e.meet ? "Google Meet" : "", e.location && !/^https?:\/\//i.test(e.location) && e.location !== e.meet ? e.location : "", e.guests > 0 ? `${e.guests} guest${e.guests === 1 ? "" : "s"}` : ""].filter(Boolean);
  const body = (
    <div className="min-w-0 flex-1">
      <div className="flex items-start gap-2 pr-3">
        <button type="button" aria-expanded={open} onClick={toggle} className="cursor-target flex min-h-11 min-w-0 flex-1 items-start gap-1 p-3 text-left sm:gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:gap-3">
            <span className={`t-meta shrink-0 sm:w-[7.5rem] sm:pt-0.5 ${live ? "font-semibold text-accent-soft" : ""}`}>{range(e)}</span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              {block ? (
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="badge px-1.5 text-xs">{block[0]}</span>
                  <span className="t-row break-words">{block[1]}</span>
                  <span className="t-meta">{block[2]}</span>
                </span>
              ) : (
                <>
                  <span className="t-row line-clamp-2 break-words">{e.title}</span>
                  {meta.length || showChip ? (
                    <span className="t-meta flex flex-wrap items-center gap-x-1.5">
                      {meta.join(" · ")}
                      {meta.length && showChip ? " · " : null}
                      {showChip && e.selfResponse ? <Chip r={e.selfResponse} /> : null}
                    </span>
                  ) : null}
                </>
              )}
            </span>
          </span>
          <ChevronDown size={14} aria-hidden="true" className={`mt-1 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {e.meet && !over ? (
          <div className="pt-1.5">
            <JoinButton meet={e.meet} />
          </div>
        ) : null}
      </div>
      {open ? <Details e={e} act={act} /> : null}
    </div>
  );
  return (
    <li className={over ? "opacity-60" : undefined}>
      <SwipeRow
        label={e.title}
        direction="left"
        radius={0}
        rowColor={p.surface}
        drawerColor={p.highlight}
        actionColor={p.toast.error.background}
        textColor={p.glide.textColor}
        actions={[
          { id: "delete", label: "Delete", icon: <Trash2 size={20} aria-hidden="true" />, onSelect: () => act({ kind: "delete", e }) },
          ...(e.meet && !over ? [{ id: "join", label: "Join", icon: <Video size={20} aria-hidden="true" />, onSelect: () => window.open(e.meet, "_blank", "noopener") }] : []),
          ...(e.allDay ? [] : [{ id: "move", label: "Move", icon: <CalendarClock size={20} aria-hidden="true" />, onSelect: () => act({ kind: "move", e }) }]),
          ...(e.canRsvp ? [{ id: "reply", label: "Reply", icon: <Reply size={20} aria-hidden="true" />, onSelect: () => !open && toggle() }] : []),
        ]}
      >
        {body}
      </SwipeRow>
    </li>
  );
}

export function CalendarView() {
  const { data, error, loading, reload } = useCalendar();
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const days = data ? groupByDay(data.events, new Date(now)) : [];
  return (
    <div data-smooth className="h-full overflow-y-auto pt-safe pr-safe pb-safe">
      <div className="mx-auto flex w-full max-w-[900px] min-w-0 flex-col gap-4 px-4 pt-6 pb-24 min-[968px]:px-8 min-[3000px]:max-w-[1800px]">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="eyebrow">Google Calendar · next 14 days</span>
            <h1 className="t-title m-0">Calendar</h1>
          </div>
          <div className="flex gap-2">
            <button type="button" aria-label="Refresh" disabled={loading} className={ghost} onClick={() => reload(true)}>
              <RefreshCw size={13} aria-hidden="true" className={loading ? "animate-spin" : ""} /> Refresh
            </button>
            {data?.state === "ok" ? (
              <button type="button" className={`cta cursor-target flex h-9 items-center gap-1.5 px-3 pointer-coarse:h-11`} onClick={() => setAction({ kind: "new" })}>
                <Plus size={14} aria-hidden="true" /> New event
              </button>
            ) : null}
          </div>
        </header>

        {error ? <p role="alert" className="t-body m-0 text-err">{error}</p> : null}
        {!data ? (
          error ? null : <p className="t-body m-0 text-muted">Loading…</p>
        ) : data.state === "signed-out" ? (
          <section className="glass p-4 sm:p-5" aria-label="Sign in to Google Calendar">
            <h2 className="t-section mb-3 flex items-center gap-2">
              <CalendarDays size={16} aria-hidden="true" /> Sign in to Google Calendar
            </h2>
            <SetupSteps />
          </section>
        ) : data.state !== "ok" ? (
          <section className="glass p-4 sm:p-5" aria-label="Calendar unavailable">
            <p role="alert" className="t-body m-0 break-words text-err">{data.message ?? "Calendar is unavailable."}</p>
          </section>
        ) : days.length === 0 ? (
          <p className="glass t-body m-0 p-4 text-muted">No events in the next 14 days.</p>
        ) : (
          <div className="flex min-w-0 flex-col gap-4 min-[3000px]:grid min-[3000px]:grid-cols-2 min-[3000px]:items-start min-[3000px]:gap-x-8">
          {days.map((d) => {
            // The now-line sits before the first timed event still ahead, so it reads as "this far into the day".
            const ahead = d.key === dayKey(new Date(now)) && d.events.some((e) => !e.allDay) ? d.events.findIndex((e) => !e.allDay && at(e.start).getTime() > now) : -2;
            const line = ahead === -1 ? d.events.length : ahead;
            return (
              <section key={d.key} aria-label={d.label}>
                <h2 className="eyebrow mb-2">{d.label}</h2>
                <ul className="glass m-0 list-none divide-y divide-line p-0">
                  {d.events.flatMap((e, i) => [
                    ...(i === line ? [<NowLine key="now" now={now} />] : []),
                    <Row key={`${e.id}|${e.start}|${rev}`} e={e} now={now} open={open === `${d.key}|${e.id}`} toggle={() => setOpen(open === `${d.key}|${e.id}` ? null : `${d.key}|${e.id}`)} act={setAction} />,
                  ])}
                  {line === d.events.length ? <NowLine now={now} /> : null}
                </ul>
              </section>
            );
          })}
          </div>
        )}
      </div>
      {action ? (
        <ActionDialog
          action={action}
          onClose={() => {
            setAction(null);
            setRev((r) => r + 1);
          }}
          onDone={() => {
            setAction(null);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

function NowLine({ now }: { now: number }) {
  return (
    <li aria-hidden="true" className="flex items-center gap-2 px-3 py-1 !border-t-0">
      <span className="t-meta w-[7.5rem] font-semibold text-accent">{hm(new Date(now))}</span>
      <span className="h-px flex-1 bg-accent" />
    </li>
  );
}
