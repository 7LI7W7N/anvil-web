// Browser Tabs: status of the OMP browser relay plus one-click chats that run the `tabs` omp skill.
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { openSession, sendCmd } from "../lib/live";
import type { TabsState } from "../lib/protocol";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";

const MODES = [
  { mode: "organize", label: "Organize", desc: "Log, then group every tab by topic into one window" },
  { mode: "close", label: "What can I close?", desc: "Log, then propose close batches you approve" },
  { mode: "hibernate", label: "Hibernate", desc: "Sleep every idle tab" },
  { mode: "log", label: "Log only", desc: "Save all tabs to Documents/TabLogs" },
  { mode: "status", label: "Status", desc: "Counts only, changes nothing" },
] as const;

export function TabsView() {
  const [st, setSt] = useState<TabsState | null>(null);
  const [busy, setBusy] = useState(false);

  // Poll while mounted: the user flips the extension on in Edge outside Anvil.
  useEffect(() => {
    let live = true;
    const tick = () => void api.getTabs().then(s => live && setSt(s), () => undefined);
    tick();
    const t = window.setInterval(tick, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const run = async (mode: string) => {
    setBusy(true);
    try {
      const { home } = await api.info();
      const key = await openSession({ cwd: home });
      await sendCmd(key, { type: "prompt", message: `Run the tabs skill (skill://tabs) in ${mode} mode.` });
    } catch (e) {
      toast({ title: "Browser Tabs", description: errText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (!st) return <p className="t-body p-6 text-muted">Loading…</p>;

  return (
    <div data-smooth className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-4 pt-6 pb-16 min-[968px]:px-8 min-[3000px]:max-w-[2000px]">
        <header className="flex flex-col gap-1">
          <span className="eyebrow">Edge Beta · OMP Browser Relay</span>
          <h1 className="t-title">Browser Tabs</h1>
        </header>

        <section aria-label="Status" className="glass flex flex-col gap-2 p-4 sm:p-5">
          <h2 className="eyebrow">Status</h2>
          <p className="t-body m-0">Relay connected: {st.relay ? "yes" : "no"}</p>
          <p className="t-body m-0">Browser extension connected: {st.extension ? "yes" : "no"}</p>
          <p className="t-body m-0">{st.tabs === null ? "No tab data" : `${st.tabs} tabs, ${st.hibernated ?? 0} hibernated`}</p>
          {/* omp starts the relay on demand, so it is down until a chat uses it; only a relay that is up with no browser needs the user. */}
          {st.extension ? null : st.relay ? (
            <p className="t-body m-0 text-muted">Open Edge Beta and switch OMP Browser Relay on in edge://extensions.</p>
          ) : (
            <p className="t-body m-0 text-muted">Relay is idle. Any action below starts it.</p>
          )}
        </section>

        <section aria-label="Actions" className="flex flex-col gap-2">
          <h2 className="eyebrow">Actions</h2>
          <ul className="m-0 grid list-none gap-2 p-0 md:grid-cols-2 min-[3000px]:grid-cols-3">
            {MODES.map(m => (
              <li key={m.mode}>
                <button type="button" disabled={(st.relay && !st.extension) || busy} onClick={() => void run(m.mode)} className="glass cursor-target flex min-h-11 w-full flex-col items-start gap-1 p-4 text-left disabled:opacity-40">
                  <span className="t-row">{m.label}</span>
                  <span className="t-body text-muted">{m.desc}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {st.lastLog ? (
          <section aria-label="Latest log" className="glass flex flex-wrap items-center gap-3 p-4 sm:p-5">
            <span className="t-meta min-w-0 flex-1 truncate" title={st.lastLog}>
              {st.lastLog.split(/[\\/]/).pop()}
            </span>
            <button
              type="button"
              onClick={() => void api.openTabLog().catch(e => toast({ title: "Browser Tabs", description: errText(e), tone: "error" }))}
              className="ghost cursor-target flex min-h-11 items-center px-3"
            >
              Open latest log
            </button>
          </section>
        ) : null}
      </div>
    </div>
  );
}
