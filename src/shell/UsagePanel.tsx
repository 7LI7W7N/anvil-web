import { Plus, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { refreshPolled, usePolled } from "../lib/polled";
import type { Usage, UsageWindow } from "../lib/protocol";
import { AccountPills, HourScale } from "./ActivityPanel";
import { AddAccount } from "./AddAccount";
import { Swatches } from "./pixel";

/** Matches the server cache; omp keeps its own provider cache underneath. */
const POLL_MS = 60_000;
const ALERT_PCT = 85;

const HOUR_MS = 3_600_000;
/**
 * Account (14 rem: 8 px square, name, 36 px reserved for the Next badge) / 24 h strip (exactly 24 M pitches minus one
 * gap, --pix-hours) / 5-hour / Weekly. Every row is two lines on the 4 px unit: line 1 is 20 px (name, badge, cells,
 * meter bar all centred on it), line 2 is 16 px (domain, percent and reset share one baseline).
 */
const COLS = "grid-cols-[minmax(0,1fr)] @[56rem]:grid-cols-[14rem_var(--pix-hours)_minmax(0,1fr)_minmax(0,1fr)]";

function until(ms: number | null, now: number): string {
  if (ms === null) return "";
  const m = Math.max(0, Math.round((ms - now) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.round(h / 24)}d`;
}

const local = (email: string) => email.split("@")[0] ?? email;
/** Name line and domain line. A numeric local part (a student id) is not a name, so it is labelled as an account number. */
function who(email: string): [string, string] {
  const l = local(email);
  return [/^\d+$/.test(l) ? `Account ${l}` : l, email.slice(l.length)];
}
const NAMES: Record<string, string> = { "5h": "5-hour", "7d": "Weekly" };
const named = (id: string, fallback: string) => NAMES[id] ?? fallback;
const dot = (w?: UsageWindow) => (!w ? "bg-faint" : w.status === "exhausted" ? "bg-heat-alert" : w.status === "warning" ? "bg-warn" : "bg-accent");
const pctTone = (w?: UsageWindow) => (w && (w.status === "exhausted" || w.usedPct >= ALERT_PCT) ? "text-err" : w && w.status === "warning" ? "text-warn" : "text-fg");

/** One limit window: bar, percent used and a plain-words reset. The short label and reset only show when the table header is hidden. */
function Meter({ w, label, short, now }: { w?: UsageWindow; label: string; short: string; now: number }) {
  const alert = !!w && (w.status === "exhausted" || w.usedPct >= ALERT_PCT);
  const wait = w?.resetsAt ? until(w.resetsAt, now) : "";
  const reset = !w ? "No data" : w.resetsAt ? `resets in ${wait}` : "no active window";
  const brief = !w ? "no data" : w.resetsAt ? `in ${wait}` : "idle";
  return (
    <div className="grid min-w-0 grid-rows-[20px_16px]" title={`${label}: ${reset}`}>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={w?.usedPct ?? 0} className="self-center h-(--pix-s) bg-heat-1">
        <div className={`h-full ${alert ? "bg-heat-alert" : "bg-heat-3"}`} style={{ width: `${Math.min(100, w?.usedPct ?? 0)}%` }} />
      </div>
      <span className="flex min-w-0 items-baseline gap-2 overflow-hidden leading-4 whitespace-nowrap">
        <span aria-hidden className="t-meta leading-4 @[56rem]:hidden">{short}</span>
        <span className={`text-[12px] leading-4 font-medium tabular-nums ${pctTone(w)}`}>{w ? `${w.usedPct}%` : "—"}</span>
        <span className="t-meta min-w-0 truncate leading-4 @[56rem]:hidden">{brief}</span>
        <span className="t-meta hidden min-w-0 truncate leading-4 @[56rem]:inline">{reset}</span>
      </span>
    </div>
  );
}

/** Anthropic account rate limits (`omp usage`) beside each account's 24 h load strip, in the Cascade pixel-pill style. */
export function UsagePanel() {
  const hist = usePolled(api.activity).data;
  const plan = usePolled(api.coding).data?.plan ?? null;
  const [usage, setUsage] = useState<Usage | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [adding, setAdding] = useState(false);

  const load = () => {
    setBusy(true);
    api
      .usage()
      .then((u) => (setUsage(u), setErr("")))
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => (setBusy(false), setNow(Date.now())));
  };

  useEffect(() => {
    load();
    const t = setInterval(() => !document.hidden && load(), POLL_MS);
    return () => clearInterval(t);
  }, []);

  const accounts = usage ? [...usage.accounts].sort((a, b) => (plan?.priority[b.email] ?? 0) - (plan?.priority[a.email] ?? 0)) : [];
  const next = plan ? accounts[0]?.email : undefined;
  const incidents = accounts.flatMap((a) => {
    const full = a.windows.find((w) => w.status === "exhausted");
    if (full) return [`${local(a.email)} hit its ${named(full.id, full.label)} limit${full.resetsAt ? `, resets in ${until(full.resetsAt, now)}` : ""}`];
    const h = hist?.accounts.find((x) => x.email === a.email);
    return /disabled|invalid|revoked/i.test(h?.status ?? "") ? [`${local(a.email)} is ${h?.status}`] : [];
  });

  return (
    <section aria-label="Account load" className="@container glass flex min-w-0 flex-col gap-3 p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-44 flex-col gap-1">
          <span className="eyebrow">Account load</span>
          <span className="t-meta">Load per hour over the last 24 h, as a share of the 5-hour limit</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => setAdding(true)} className="ghost cursor-target flex h-8 items-center gap-1.5 px-2.5 pointer-coarse:h-11">
            <Plus size={14} aria-hidden="true" />
            <span className="t-meta text-fg">Add account</span>
          </button>
          <button
            type="button"
            aria-label="Refresh usage"
            title={usage ? `Updated ${new Date(usage.fetchedAt).toLocaleTimeString()}` : "Refresh"}
            disabled={busy}
            onClick={() => (load(), void refreshPolled(api.coding), void refreshPolled(api.activity))}
            className="ghost cursor-target grid size-8 shrink-0 place-items-center pointer-coarse:size-11 disabled:opacity-50"
          >
            <RefreshCw size={14} aria-hidden="true" className={busy && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "animate-spin" : undefined} />
          </button>
        </div>
      </header>

      {err ? (
        <p role="alert" className="t-meta border border-err/40 px-3 py-2 text-err">
          {err}
        </p>
      ) : null}

      {!usage && !err ? <p className="t-body text-muted">Loading usage…</p> : null}
      {usage && usage.accounts.length === 0 ? <p className="t-body text-muted">No Anthropic accounts are logged in to omp.</p> : null}

      {accounts.length ? (
        <div className="flex min-w-0 flex-col gap-3">
          <div aria-hidden className="@[56rem]:hidden">
            <HourScale />
          </div>
          <div aria-hidden className={`hidden items-baseline gap-x-4 border-b border-line pb-2 @[56rem]:grid ${COLS}`}>
            <span className="t-meta leading-4">Account</span>
            <HourScale />
            <span className="t-meta leading-4">5-hour</span>
            <span className="t-meta leading-4">Weekly</span>
          </div>
          <ul className="m-0 flex list-none flex-col gap-4 p-0 @[56rem]:gap-3">
            {accounts.map((a) => {
              const h = hist?.accounts.find((x) => x.email === a.email);
              const w5 = a.windows.find((w) => w.id === "5h");
              const w7 = a.windows.find((w) => w.id === "7d");
              const hoursFrom = hist?.hoursFrom ?? 0;
              // the server caches history for 10 min: the current hour borrows the live 5 h reading when it has no snapshot yet
              const live = w5 && h && h.hours[23] === null && now - (hoursFrom + 23 * HOUR_MS) < HOUR_MS;
              const hours = h ? (live ? [...h.hours.slice(0, 23), w5.status === "exhausted" ? 1 : w5.usedPct / 100] : h.hours) : null;
              const [name, domain] = who(a.email);
              return (
                <li key={a.email} className={`grid min-w-0 gap-x-4 gap-y-2 ${COLS}`}>
                  <div className="grid min-w-0 grid-cols-[8px_minmax(0,max-content)_minmax(0,1fr)_36px] grid-rows-[20px] gap-x-2 @[56rem]:grid-cols-[8px_minmax(0,1fr)_36px] @[56rem]:grid-rows-[20px_16px]" title={a.email}>
                    <span aria-hidden className={`pix-s pix-cell self-center ${dot(w5 ?? w7)}`} />
                    <span className="t-row min-w-0 truncate leading-5 @[56rem]:col-start-2">{name}</span>
                    <span className="t-meta min-w-0 truncate leading-5 @[56rem]:col-start-2 @[56rem]:col-end-4 @[56rem]:row-start-2 @[56rem]:leading-4">{domain}</span>
                    {a.email === next ? <span className="badge col-start-4 self-center @[56rem]:col-start-3 @[56rem]:row-start-1">Next</span> : null}
                  </div>
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[20px] @[56rem]:grid-rows-[20px_16px]">
                    <div className="self-center">{hours ? <AccountPills email={a.email} hours={hours} hoursFrom={hoursFrom} /> : <span className="t-meta leading-4">{hist ? "No history" : "…"}</span>}</div>
                  </div>
                  {a.windows.length ? (
                    <div className="grid grid-cols-2 gap-x-3 @[56rem]:contents">
                      <Meter w={w5} label="5-hour" short="5h" now={now} />
                      <Meter w={w7} label="Weekly" short="Wk" now={now} />
                    </div>
                  ) : (
                    <span className="t-meta leading-4 text-muted @[56rem]:col-span-2">No usage data yet</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {accounts.length ? (
        <div className="t-meta m-0 mt-1 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-line pt-3 leading-4">
          <p className="m-0 flex h-4 min-w-0 items-center gap-2">
            {incidents.length ? (
              <>
                <span aria-hidden className="pix-s pix-cell bg-heat-alert" />
                <span className="min-w-0 truncate" title={incidents.join("; ")}>
                  {incidents.join(" · ")}
                </span>
              </>
            ) : (
              "No account is exhausted or disabled"
            )}
          </p>
          <div aria-hidden className="flex h-4 items-center gap-2">
            <Swatches swatches={[{ className: "border border-line" }]} />
            <span className="mr-2">No reading</span>
            <span>Less</span>
            <Swatches swatches={[{ className: "bg-heat-1" }, { className: "bg-heat-2" }, { className: "bg-heat-3" }, { className: "bg-heat-alert" }]} />
            <span>Over {ALERT_PCT}%</span>
          </div>
        </div>
      ) : null}

      {adding ? (
        <AddAccount
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            load();
          }}
        />
      ) : null}
    </section>
  );
}
