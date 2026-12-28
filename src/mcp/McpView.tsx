// MCP page: status of Anvil's own MCP endpoint, its tools and recent calls.
import { useEffect, useState } from "react";
import KeyReveal from "../components/reactbits/KeyReveal/KeyReveal";
import { hm } from "../calendar/lib";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";
import type { McpStatus } from "./types";

const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

const seg = (on: boolean) => `ghost cursor-target h-9 px-3 pointer-coarse:h-11 pointer-coarse:min-w-11 ${on ? "text-fg" : "text-muted"}`;

function ToolDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <p className={`t-meta max-w-[80ch] ${open ? "" : "line-clamp-2"}`}>{text}</p>
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="t-meta cursor-target text-accent-soft hover:text-accent-hover pointer-coarse:min-h-11">
        {open ? "Show less" : "Show more"}
      </button>
    </div>
  );
}

export function McpView() {
  const [st, setSt] = useState<McpStatus | null>(null);
  const [q, setQ] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = () => api.mcp().then(setSt, e => toast({ title: "MCP status failed", description: errText(e), tone: "error" }));

  useEffect(() => {
    void load();
    const t = window.setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => clearInterval(t);
  }, []);

  if (!st) return <p className="t-body p-6 text-muted">Loading…</p>;

  const needle = q.trim().toLowerCase();
  const calls = st.calls.filter(c => (!errorsOnly || !c.ok) && (!needle || `${c.tool ?? ""} ${c.method} ${c.args ?? ""}`.toLowerCase().includes(needle)));
  const token = /Bearer\s+([^"\s]+)/.exec(st.config ?? "")?.[1] ?? "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(st.config ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      toast({ title: "Copy failed", description: errText(e), tone: "error" });
    }
  };

  return (
    <div data-smooth className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-4 pt-6 pb-16 min-[968px]:px-8 min-[3000px]:grid min-[3000px]:max-w-[2000px] min-[3000px]:grid-cols-2 min-[3000px]:grid-rows-[auto_auto_1fr] min-[3000px]:items-start">
        <header className="flex flex-wrap items-end justify-between gap-3 min-[3000px]:col-span-2">
          <div className="flex flex-col gap-1">
            <span className="eyebrow">Model Context Protocol</span>
            <h1 className="t-title">MCP</h1>
          </div>
          <button type="button" onClick={() => void load()} className="ghost cursor-target h-9 px-3 pointer-coarse:h-11">Refresh</button>
        </header>

        <section aria-label="Server" className="glass flex flex-col gap-3 p-4 sm:p-5 min-[3000px]:col-start-1">
          <div className="t-section">Anvil server</div>
          <div className="flex flex-col gap-0.5">
            <span className="t-meta">Endpoint</span>
            <span className="t-body select-text break-all">{st.url}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="t-meta">Registered in omp</span>
            <span className="t-body">
              <span className={st.registered ? "text-ok" : "text-warn"}>{st.registered ? "Yes" : "No"}</span>
              {st.registered ? null : <span className="text-muted"> · Add it to ~/.omp/agent/mcp.json</span>}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="t-meta">Last client</span>
            <span className="t-body">{st.lastClient ? `${st.lastClient.name} · ${ago(st.lastClient.at)}` : "No client yet since the server started"}</span>
          </div>
          {token ? (
            <div className="flex min-w-0 flex-col gap-1">
              <span className="t-meta">Bearer token</span>
              <KeyReveal
                value={token}
                label="MCP bearer token"
                mode="toggle"
                hideAfter={8000}
                prefix={4}
                suffix={4}
                width={720}
                radius={0}
                background="var(--color-raised)"
                color="var(--color-fg)"
                accent="var(--color-accent-soft)"
                className="border border-line"
              />
            </div>
          ) : null}
          {st.config !== null ? (
            <div>
              <button type="button" onClick={() => void copy()} className="cta cursor-target h-9 px-4 pointer-coarse:h-11">{copied ? "Copied" : "Copy config"}</button>
            </div>
          ) : null}
          <p className="t-meta">Tools that start or prompt chats ask you first in omp.</p>
        </section>

        <section aria-label="Tools" className="glass flex flex-col gap-3 p-4 sm:p-5 min-[3000px]:col-start-2 min-[3000px]:row-span-2 min-[3000px]:row-start-2">
          <div className="t-section">Tools ({st.tools.length})</div>
          <ul className="flex flex-col gap-3">
            {st.tools.map(t => (
              <li key={t.name} className="flex min-w-0 flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="t-row">{t.name}</span>
                  <span className="badge">{t.readOnly ? "read" : "write"}</span>
                </div>
                <ToolDescription text={t.description} />
              </li>
            ))}
          </ul>
        </section>

        <section aria-label="Calls" className="glass flex flex-col gap-3 p-4 sm:p-5 min-[3000px]:col-start-1">
          <div className="t-section">Recent calls</div>
          <div className="flex flex-wrap items-center gap-2">
            <input className="field h-9 min-w-0 flex-1 pointer-coarse:h-11" type="search" placeholder="Filter by tool, method or args" aria-label="Filter calls" value={q} onChange={e => setQ(e.target.value)} />
            <button type="button" aria-pressed={!errorsOnly} onClick={() => setErrorsOnly(false)} className={seg(!errorsOnly)}>All</button>
            <button type="button" aria-pressed={errorsOnly} onClick={() => setErrorsOnly(true)} className={seg(errorsOnly)}>Errors</button>
          </div>
          {calls.length ? (
            <ul className="flex flex-col gap-3">
              {calls.map((c, i) => (
                <li key={`${c.at}-${i}`} className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex min-w-0 items-baseline gap-3">
                    <span className="t-meta shrink-0">{hm(new Date(c.at))}</span>
                    <span className="t-row shrink-0">{c.tool ?? c.method}</span>
                    <span className={`t-meta min-w-0 flex-1 truncate ${c.ok ? "text-ok" : "text-err"}`} title={c.ok ? undefined : (c.error ?? "error")}>{c.ok ? "ok" : (c.error ?? "error")}</span>
                    <span className="t-meta shrink-0">{c.ms} ms</span>
                  </div>
                  {c.args ? <div className="t-meta truncate" title={c.args}>{c.args}</div> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="t-body text-muted">{st.calls.length ? "No calls match." : "No calls yet. Ask an omp chat to use Anvil, e.g. \"check my usage via Anvil\"."}</p>
          )}
        </section>
      </div>
    </div>
  );
}
