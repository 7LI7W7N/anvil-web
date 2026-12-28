// Sessions running in a terminal `omp` (not spawned by Anvil): recent session files whose omp OS lease is held by
// another process. Polled only while a WS client is connected.
import { dlopen, FFIType, ptr } from "bun:ffi";
import type { SessionSummary, TerminalSession } from "../src/lib/protocol";
import { heldSessions } from "./cli";
import { listSessions, normPath, sessionPathInside } from "./scan";
import { POWERSHELL } from "./local";

const WINDOW_MS = 24 * 3600 * 1000;
const EVERY_MS = 3000;

let list: TerminalSession[] = [];
export const terminalList = (): TerminalSession[] => list;

/** True when another process holds this session's lease. */
export async function sessionHeld(id: string): Promise<boolean> {
  return (await heldSessions([id])).has(id);
}

export function startTerminalWatch(opts: { clients: () => number; anvilOwned: () => { ids: string[]; paths: string[] }; onChange: (l: TerminalSession[]) => void }): void {
  let busy = false;
  // Probing is read-only (`omp session lease` never takes the lease), but each probe spawns omp: only probe the first pass,
  // then sessions that were held last time or whose file changed since (a terminal omp writes on resume and on every turn).
  const seen = new Map<string, number>();
  const tick = async () => {
    if (busy || opts.clients() === 0) return;
    busy = true;
    try {
      const own = opts.anvilOwned();
      const ownIds = new Set(own.ids);
      const ownPaths = new Set(own.paths.map(normPath));
      const held = new Set(list.map((s) => s.id));
      const cutoff = Date.now() - WINDOW_MS;
      const probe: SessionSummary[] = [];
      for (const s of await listSessions()) {
        if (s.modified < cutoff) break; // sorted newest first
        const changed = seen.get(s.id) !== s.modified;
        seen.set(s.id, s.modified);
        if (ownIds.has(s.id) || ownPaths.has(normPath(s.path))) continue;
        if (changed || held.has(s.id)) probe.push(s);
      }
      const leased = await heldSessions(probe.map((s) => s.id));
      const next: TerminalSession[] = probe.filter((s) => leased.has(s.id)).map((s) => ({ id: s.id, path: s.path, cwd: s.cwd, title: s.title, modified: s.modified }));
      if (JSON.stringify(next) !== JSON.stringify(list)) {
        list = next;
        opts.onChange(list);
      }
    } catch {
      // omp missing or scan failed: keep the last list
    } finally {
      busy = false;
    }
  };
  setInterval(() => void tick(), EVERY_MS);
  void tick();
}

// ---- take over -----------------------------------------------------------------------------------------------------

// A terminal omp keeps its session .jsonl open, so Windows Restart Manager (the API installers use to find "who has
// this file open") names the holder exactly. No handle-table scraping, no guessing from logs.
const rm = process.platform === "win32"
  ? dlopen("rstrtmgr.dll", {
      RmStartSession: { args: [FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.u32 },
      RmRegisterResources: { args: [FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.u32 },
      RmGetList: { args: [FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.u32 },
      RmEndSession: { args: [FFIType.u32], returns: FFIType.u32 },
    }).symbols
  : undefined;
const INFO_SIZE = 668; // RM_PROCESS_INFO: RM_UNIQUE_PROCESS (12) + WCHAR[256] + WCHAR[64] + 4 x 4-byte fields
const wide = (s: string) => Buffer.from(`${s}\0`, "utf16le");

/** PIDs of processes that hold `file` open (Windows only). */
export function fileHolders(file: string): number[] {
  if (!rm) return [];
  const handle = new Uint32Array(1);
  const key = Buffer.alloc(66); // CCH_RM_SESSION_KEY + 1 wide chars
  if (rm.RmStartSession(ptr(handle), 0, ptr(key)) !== 0) return [];
  try {
    const name = wide(file);
    const names = new BigUint64Array([BigInt(ptr(name))]);
    if (rm.RmRegisterResources(handle[0], 1, ptr(names), 0, null, 0, null) !== 0) return [];
    const needed = new Uint32Array(1);
    const count = new Uint32Array([16]);
    const infos = Buffer.alloc(INFO_SIZE * 16);
    const reasons = new Uint32Array(1);
    if (rm.RmGetList(handle[0], ptr(needed), ptr(count), ptr(infos), ptr(reasons)) !== 0) return [];
    return Array.from({ length: count[0] }, (_, i) => infos.readUInt32LE(i * INFO_SIZE));
  } finally {
    rm.RmEndSession(handle[0]);
  }
}

function processInfo(pid: number): { name: string; parent: number; parentName: string } | undefined {
  const ps = Bun.spawnSync(
    [POWERSHELL, "-NoProfile", "-Command", `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { $q = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"; "$($p.Name)|$($p.ParentProcessId)|$($q.Name)|$($p.CommandLine)" }`],
    { stdout: "pipe", stderr: "ignore", timeout: 10_000 },
  );
  const [name, parent, parentName, cmd] = ps.stdout.toString().trim().split("|");
  // only an interactive omp: the compiled omp.exe, or the bun-run package; not rpc children or omp's worker processes
  if (!name || !(/^omp(\.exe)?$/i.test(name) || cmd?.includes("pi-coding-agent")) || /--mode\s+rpc|__omp_worker/.test(cmd ?? "")) return undefined;
  return { name, parent: Number(parent), parentName: parentName ?? "" };
}

/** A terminal session counts as busy while its file changed in the last few seconds (a turn is streaming). */
export const BUSY_MS = 15_000;

/**
 * Close the terminal omp that holds `path` so Anvil can resume it in place. Refuses while the terminal is writing,
 * or when the holder is not exactly one interactive omp. Kills the `omp.exe` launcher tree so the terminal returns to
 * its prompt, then waits for omp's session lease to drop.
 */
export async function takeOver(path: string): Promise<void> {
  const file = sessionPathInside(path);
  if (!file) throw new Error("not a session file");
  const s = list.find((t) => normPath(t.path) === normPath(file));
  if (!s) throw new Error("This chat is not open in a terminal anymore. Continue it normally.");
  const age = Date.now() - (await Bun.file(file).stat()).mtimeMs;
  if (age < BUSY_MS) throw new Error("The terminal is still working on this chat. Wait for it to finish, then take over.");
  const pids = fileHolders(file);
  const holders = pids.map((pid) => ({ pid, info: processInfo(pid) })).filter((h) => h.info);
  if (holders.length !== 1 || pids.length !== 1) throw new Error("Could not tell which terminal holds this chat. Close it there instead.");
  const { pid, info } = holders[0]!;
  const root = info!.parentName.toLowerCase() === "omp.exe" ? info!.parent : pid;
  Bun.spawnSync(["taskkill", "/PID", String(root), "/T", "/F"], { stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 20; i++) {
    if (!(await sessionHeld(s.id))) {
      list = list.filter((t) => t.id !== s.id);
      return;
    }
    await Bun.sleep(250);
  }
  throw new Error("The terminal omp did not exit. Close it there instead.");
}
