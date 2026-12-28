// One-shot `omp` CLI calls: version, models, roles.
import type { ModelInfo, Roles, Usage, UsageAccount, UsagePool } from "../src/lib/protocol";
import { isRec } from "../src/lib/util";

export function ompPath(): string {
  const p = Bun.which("omp", { PATH: process.env.PATH });
  if (!p) throw new Error("omp not found on PATH");
  return p;
}

export async function omp(args: string[]): Promise<string> {
  const proc = Bun.spawn([ompPath(), ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), 60_000);
  try {
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0) throw new Error(`omp ${args.slice(0, 2).join(" ")} exited ${code}: ${(err || out).trim().slice(0, 500)}`);
    return out;
  } finally {
    clearTimeout(timer);
  }
}

let version: Promise<string> | undefined;
export function ompVersion(): Promise<string> {
  version ??= omp(["--version"]).then((s) => s.trim().replace(/^omp\//, ""));
  version.catch(() => (version = undefined));
  return version;
}

/** Which of these sessions a running omp owns (`omp session lease`, probed without taking the lease). `unknown` ids could not be probed and count as free. */
export async function heldSessions(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const r: unknown = JSON.parse(await omp(["session", "lease", "--json", "--", ...ids]));
  return new Set(isRec(r) && Array.isArray(r.held) ? r.held.filter((x): x is string => typeof x === "string") : []);
}

/** Renames a session no Anvil chat has open: resumes it in a short-lived headless `omp --mode rpc` and sends `set_session_name`. Caller checks the lease first. */
export async function renameOffline(cwd: string, path: string, title: string): Promise<void> {
  const proc = Bun.spawn([ompPath(), "--mode", "rpc", "--cwd", cwd, "--resume", path, "--no-tools", "--no-extensions", "--no-skills", "--no-lsp"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), 30_000);
  try {
    let sent = false;
    let buf = "";
    for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
      buf += Buffer.from(chunk).toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        let f: unknown;
        try {
          f = JSON.parse(line);
        } catch {
          continue;
        }
        if (!isRec(f)) continue;
        if (f.type === "ready" && !sent) {
          sent = true;
          proc.stdin.write(`${JSON.stringify({ id: "rename", type: "set_session_name", name: title })}\n`);
          proc.stdin.flush();
        } else if (f.type === "response" && f.id === "rename") {
          if (f.success !== true) throw new Error(typeof f.error === "string" ? f.error : "omp rejected the title");
          return;
        }
      }
    }
    throw new Error("omp exited before answering the rename");
  } finally {
    clearTimeout(timer);
    proc.stdin.end(); // closing stdin makes omp flush and exit
    await Promise.race([proc.exited, Bun.sleep(5000)]);
    proc.kill();
  }
}

let models: { at: number; data: ModelInfo[] } | undefined;
export async function listModels(): Promise<ModelInfo[]> {
  if (models && Date.now() - models.at < 10 * 60_000) return models.data;
  const raw: unknown = JSON.parse(await omp(["models", "--json"]));
  const list = typeof raw === "object" && raw !== null && "models" in raw && Array.isArray(raw.models) ? (raw.models as Record<string, unknown>[]) : [];
  const data = list.map((m) => ({
    selector: String(m.selector),
    provider: String(m.provider),
    id: String(m.id),
    name: String(m.name ?? m.id),
    contextWindow: Number(m.contextWindow ?? 0),
    reasoning: m.reasoning === true,
  }));
  models = { at: Date.now(), data };
  return data;
}

export async function getRoles(): Promise<Roles> {
  const raw: unknown = JSON.parse(await omp(["config", "get", "modelRoles", "--json"]));
  const v = typeof raw === "object" && raw !== null && "value" in raw ? raw.value : undefined;
  const out: Roles = {};
  if (typeof v === "object" && v !== null) for (const [k, s] of Object.entries(v)) if (typeof s === "string") out[k] = s;
  return out;
}

// `omp config set modelRoles.<role> …` is rejected ("Unknown setting"); the record is set whole, as JSON.
// Serialised so two PUTs cannot interleave their read-modify-write.
let roleLock: Promise<unknown> = Promise.resolve();
export function setRole(role: string, selector: string): Promise<Roles> {
  const run = async () => {
    const next = { ...(await getRoles()), [role]: selector };
    await omp(["config", "set", "modelRoles", JSON.stringify(next), "--json"]);
    return getRoles();
  };
  const p = roleLock.then(run, run);
  roleLock = p.catch(() => undefined);
  return p;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (typeof v === "object" && v !== null ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Pure mapping of `omp usage --json` to the slim DTO; exported for the test. */
export function parseUsage(raw: unknown, provider: string): Usage {
  const j = rec(raw);
  const reports = arr(j.reports).map(rec).filter((r) => r.provider === provider);
  const accounts: UsageAccount[] = reports.map((r) => {
    const m = rec(r.metadata);
    return {
      email: String(m.email ?? m.accountId ?? "account"),
      org: String(m.orgName ?? ""),
      windows: arr(r.limits).map((l) => {
        const L = rec(l);
        const w = rec(L.window);
        const a = rec(L.amount);
        const used = typeof a.usedFraction === "number" ? a.usedFraction * 100 : Number(a.used ?? 0);
        return {
          // Limit id/label, not the window's: omp also reports per-tier caps (e.g. "7 Day (Fable)") on the same window.
          id: String(L.id ?? w.id ?? "").replace(`${provider}:`, ""),
          label: String(L.label ?? w.label ?? "").replace(/^Claude /, ""),
          usedPct: Math.max(0, Math.min(100, Math.round(used))),
          resetsAt: typeof w.resetsAt === "number" ? w.resetsAt : null,
          status: String(L.status ?? "ok"),
        };
      }),
    };
  });
  // omp puts accounts whose usage fetch failed (e.g. rate-limited) here; keep them so every account shows.
  for (const x of arr(j.accountsWithoutUsage).map(rec)) {
    if (x.provider !== provider) continue;
    const email = String(x.email ?? x.accountId ?? "account");
    if (!accounts.some((a) => a.email === email)) accounts.push({ email, org: String(x.orgName ?? ""), windows: [] });
  }
  const pool: UsagePool[] = arr(rec(j.capacity)[provider]).map((c) => {
    const C = rec(c);
    return { window: [C.window, C.meter].filter(Boolean).join(" "), accounts: Number(C.accounts ?? 0), remaining: Number(C.remainingAccounts ?? 0) };
  });
  const fetchedAt = Math.max(0, ...reports.map((r) => Number(r.fetchedAt ?? 0))) || Number(j.generatedAt ?? Date.now());
  return { provider, fetchedAt, accounts, pool };
}

// omp caches provider reports itself; this only stops several open tabs from each spawning `omp usage`.
// Never run `omp usage invalidate` from here: it drops omp's cached reports, and Anthropic's usage endpoint then
// refuses most accounts for a while, so they fall into `accountsWithoutUsage` with no numbers.
let usage: { at: number; data: Promise<Usage> } | undefined;
export function getUsage(): Promise<Usage> {
  if (usage && Date.now() - usage.at < 30_000) return usage.data;
  const data = omp(["usage", "--provider", "anthropic", "--json"]).then((out) => parseUsage(JSON.parse(out), "anthropic"));
  usage = { at: Date.now(), data };
  data.catch(() => (usage = undefined));
  return data;
}

/** Drops only this server's 30 s cache (not omp's, see above) so a just-added account shows up. */
export const invalidateUsage = () => void (usage = undefined);
