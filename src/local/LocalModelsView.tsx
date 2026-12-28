// Local Models: start one llama.cpp model (through ~/llama.cpp/start-local.ps1) and chat with it in omp.
import { Cpu, Play, Square } from "lucide-react";
import { useEffect, useState } from "react";
import StatusMark from "../components/reactbits/StatusMark/StatusMark";
import { NewSessionComposer } from "../chat/NewSession";
import { ProjectPicker } from "../shell/Home";
import { usePalette } from "../shell/colors";
import { errText } from "../lib/util";
import { toast } from "../lib/toast";
import type { LocalModel, LocalState } from "./types";

const ABSOLUTE = /^([a-zA-Z]:[\\/]|\/|\\\\)/;
const gb = (mb: number) => (mb / 1024).toFixed(1);

async function call(path: string, body?: unknown): Promise<LocalState> {
  const res = await fetch(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.text()) || `${path}: ${res.status}`);
  return res.json() as Promise<LocalState>;
}

export function LocalModelsView() {
  const pal = usePalette();
  const [st, setSt] = useState<LocalState | null>(null);
  const [busy, setBusy] = useState(false);
  const [cwd, setCwd] = useState("");

  // Poll while the page is open: loading takes ~10-60 s and the server can also be started or stopped from a terminal.
  useEffect(() => {
    let live = true;
    const tick = () => void call("/api/local").then(s => live && setSt(s), () => undefined);
    tick();
    const t = window.setInterval(tick, 2000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      setSt(await call(path, body ?? {}));
    } catch (e) {
      toast({ title: "Local model", description: errText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const startModel = (m: LocalModel) => {
    // The launcher frees VRAM by closing these apps before it starts (see start-local.ps1).
    if (!window.confirm(`Start ${m.alias}?\n\nThis stops any running local model and closes Discord, Steam, WhatsApp, Mailspring and Nuvio to free GPU memory.`)) return;
    void act("/api/local/start", { key: m.key });
  };

  if (!st) return <p className="t-body p-6 text-muted">Loading…</p>;
  if (!st.available)
    return (
      <div className="mx-auto max-w-[760px] px-4 pt-8">
        <h1 className="t-title">Local Models</h1>
        <p className="t-body mt-3 text-muted">
          No launcher found at <code className="font-mono text-[13px]">~/llama.cpp/start-local.ps1</code>. Set <code className="font-mono text-[13px]">ANVIL_LLAMA_DIR</code> if llama.cpp lives elsewhere.
        </p>
      </div>
    );

  const running = st.models.find(m => m.alias === st.running);
  const status = st.server === "ready" ? "done" : st.server === "loading" ? "running" : "pending";

  return (
    <div data-smooth className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-4 pt-6 pb-16 min-[968px]:px-8 min-[3000px]:max-w-[2000px]">
        <header className="flex flex-col gap-1">
          <span className="eyebrow">llama.cpp · port 8181</span>
          <h1 className="t-title">Local Models</h1>
          <p className="t-body text-muted">One model runs at a time on your GPU. omp sees it as <code className="font-mono text-[13px]">llama.cpp/&lt;alias&gt;</code>.</p>
        </header>

        <section aria-label="Server" className="glass flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-3">
            <StatusMark status={status} size={20} color={pal.soft} doneColor={pal.ok} errorColor={pal.mark.errorColor} />
            <div className="min-w-0 flex-1">
              <div className="t-section">{st.server === "ready" ? (st.running ?? "Running") : st.server === "loading" ? "Loading model…" : "No model running"}</div>
              <div className="t-meta">
                {st.vram ? `GPU memory ${gb(st.vram.usedMb)} / ${gb(st.vram.totalMb)} GB` : "GPU memory unknown"}
                {running ? ` · ${running.note}` : ""}
              </div>
            </div>
            {st.server !== "stopped" ? (
              <button type="button" disabled={busy} onClick={() => void act("/api/local/stop")} className="ghost cursor-target flex h-9 items-center gap-1.5 px-3 text-err pointer-coarse:h-11">
                <Square size={12} fill="currentColor" aria-hidden="true" /> Stop
              </button>
            ) : null}
          </div>
          {st.log.length ? <pre className="max-h-40 overflow-auto border border-[var(--shell-border)] bg-bg p-3 font-code text-xs leading-relaxed text-muted">{st.log.join("\n")}</pre> : null}
        </section>

        {st.server === "ready" && st.running ? (
          <section aria-label="Chat" className="glass flex min-w-0 flex-col gap-4 p-4 sm:p-5">
            <div className="eyebrow">New chat on {st.running}</div>
            <ProjectPicker cwd={cwd} onPick={setCwd} />
            {ABSOLUTE.test(cwd) ? (
              <NewSessionComposer key={st.running} cwd={cwd} model={`llama.cpp/${st.running}`} placeholder={`Message ${st.running}…  /commands  @files`} />
            ) : (
              <p className="t-body border border-dashed border-line px-4 py-6 text-center text-muted">Pick a project or type an absolute path to start.</p>
            )}
          </section>
        ) : null}

        <section aria-label="Models" className="flex flex-col gap-2">
          <h2 className="eyebrow">Models ({st.models.length})</h2>
          <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2 p-0 md:grid-cols-[repeat(2,minmax(0,1fr))] min-[3000px]:grid-cols-[repeat(3,minmax(0,1fr))]">
            {st.models.map(m => {
              const on = m.alias === st.running;
              return (
                <li key={m.key} className={`glass flex min-w-0 flex-col gap-2 p-4 ${on ? "border-accent/50" : ""}`}>
                  <div className="flex items-start gap-3">
                    <Cpu size={16} aria-hidden="true" className={`mt-0.5 shrink-0 ${on ? "text-ok" : "text-faint"}`} />
                    <div className="min-w-0 flex-1">
                      <div className="t-row truncate">{m.alias}</div>
                      <div className="t-meta truncate" title={m.file}>
                        {m.key} · {m.file}
                      </div>
                    </div>
                    {on ? (
                      <span className="badge" data-tone="accent">
                        running
                      </span>
                    ) : (
                      <button type="button" disabled={busy || !m.exists || st.server === "loading"} onClick={() => startModel(m)} className="ghost cursor-target flex h-8 shrink-0 items-center gap-1.5 px-2.5 pointer-coarse:h-11">
                        <Play size={12} aria-hidden="true" /> Start
                      </button>
                    )}
                  </div>
                  <p className="t-body m-0 min-w-0 break-words text-muted">{m.exists ? m.note : `Missing file in ~/models. ${m.note}`}</p>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
