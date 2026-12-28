// Local models: start/stop llama-server through the user's own launcher (~/llama.cpp/start-local.ps1) and report its state.
// The launcher stays the single source of truth for the model list, flags and port; we only parse its `$models` table.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { LocalModel, LocalState } from "../src/local/types";
import { HttpError } from "./folders";
import { HOME } from "./scan";
import { readJson } from "../src/lib/util";

const DIR = process.env.ANVIL_LLAMA_DIR ?? join(HOME, "llama.cpp");
const SCRIPT = join(DIR, "start-local.ps1");
const MODELS_DIR = join(HOME, "models");
const PORT = 8181; // start-local.ps1 binds 8181 (8080 sits in a Windows-reserved range); omp's models.yml points there too
const BASE = `http://127.0.0.1:${PORT}`;
export const POWERSHELL = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

/** Rows like `qwen = @{ Alias = '...'; File = '...'; Mtp = $true; Note = '...' }`. */
function readModels(): LocalModel[] {
  if (!existsSync(SCRIPT)) return [];
  const rows = readFileSync(SCRIPT, "utf8").matchAll(/^\s*(\w+)\s*=\s*@\{\s*Alias\s*=\s*'([^']+)';\s*File\s*=\s*'([^']+)';[^}]*?Note\s*=\s*'([^']*)'/gm);
  return [...rows].map(([, key, alias, file, note]) => ({ key: key as string, alias: alias as string, file: file as string, note: note as string, exists: existsSync(join(MODELS_DIR, file as string)) }));
}

let proc: Bun.Subprocess | undefined;
const log: string[] = [];
const keep = (line: string) => {
  log.push(line);
  if (log.length > 40) log.shift();
};

async function pipe(stream: ReadableStream<Uint8Array>): Promise<void> {
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of stream) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const l of lines) if (l.trim()) keep(l.trimEnd());
  }
}

async function probe(): Promise<Pick<LocalState, "server" | "running">> {
  try {
    const h = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(800) });
    if (h.status === 503) return { server: "loading", running: null };
    if (!h.ok) return { server: "stopped", running: null };
    const m = (await (await fetch(`${BASE}/v1/models`, { signal: AbortSignal.timeout(800) })).json()) as { data?: { id?: string }[] };
    return { server: "ready", running: m.data?.[0]?.id ?? null };
  } catch {
    // Not listening: still "loading" if we launched it and it has not exited.
    return { server: proc && proc.exitCode === null ? "loading" : "stopped", running: null };
  }
}

async function vram(): Promise<LocalState["vram"]> {
  const smi = Bun.which("nvidia-smi");
  if (!smi) return null;
  const p = Bun.spawn([smi, "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"], { stdout: "pipe", stderr: "ignore", windowsHide: true, timeout: 3000 });
  const [used, total] = (await new Response(p.stdout).text()).split(",").map((n) => Number(n.trim()));
  return used !== undefined && total !== undefined && Number.isFinite(used) && Number.isFinite(total) ? { usedMb: used, totalMb: total } : null;
}

async function state(): Promise<LocalState> {
  const models = readModels();
  const [s, v] = await Promise.all([probe(), vram()]);
  return { available: models.length > 0, models, ...s, vram: v, log: [...log] };
}

async function start(key: string): Promise<void> {
  if ((await probe()).server === "loading") throw new HttpError(409, "a model is still loading");
  if (!readModels().some((m) => m.key === key)) throw new HttpError(400, "unknown model");
  if (proc && proc.exitCode === null) Bun.spawnSync(["taskkill", "/PID", String(proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" });
  log.length = 0;
  keep(`Starting ${key}…`);
  // The launcher stops any running llama-server first (one model at a time on port 8181) and frees VRAM.
  // It keeps running after Anvil exits, like a server started from a terminal.
  proc = Bun.spawn([POWERSHELL, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, key], { cwd: DIR, stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true });
  void pipe(proc.stdout as ReadableStream<Uint8Array>);
  void pipe(proc.stderr as ReadableStream<Uint8Array>);
}

function stop(): void {
  // Launcher tree first (else it may respawn llama-server), then by image name like the launcher itself: also stops a server started from a terminal.
  if (proc && proc.exitCode === null) Bun.spawnSync(["taskkill", "/PID", String(proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" });
  Bun.spawnSync(["taskkill", "/IM", "llama-server.exe", "/F"], { stdout: "ignore", stderr: "ignore" });
  proc = undefined;
  keep("Stopped.");
}

export async function localRoute(req: Request, url: URL): Promise<Response | undefined> {
  if (!url.pathname.startsWith("/api/local")) return undefined;
  try {
    if (url.pathname === "/api/local" && req.method === "GET") return Response.json(await state());
    if (url.pathname === "/api/local/start" && req.method === "POST") {
      const body = await readJson(req);
      await start(typeof body.key === "string" ? body.key : "");
      return Response.json(await state());
    }
    if (url.pathname === "/api/local/stop" && req.method === "POST") {
      stop();
      return Response.json(await state());
    }
    return new Response("not found", { status: 404 });
  } catch (e) {
    if (e instanceof HttpError) return new Response(e.message, { status: e.status });
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 });
  }
}
