// Browser Tabs: report the OMP browser relay's tab state and open the newest TabLogs report. Triage itself runs in the `tabs` omp skill.
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { TabsState } from "../src/lib/protocol";

const RELAY = "http://127.0.0.1:9224";
const LOGS = join(homedir(), "Documents", "TabLogs");

const getJson = async (path: string): Promise<unknown> => (await fetch(RELAY + path, { signal: AbortSignal.timeout(1500) })).json();

function lastLog(): string | null {
  try {
    let best: { path: string; mtime: number } | null = null;
    for (const name of readdirSync(LOGS)) {
      if (!name.toLowerCase().endsWith(".md")) continue;
      const path = join(LOGS, name);
      const mtime = statSync(path).mtimeMs;
      if (!best || mtime > best.mtime) best = { path, mtime };
    }
    return best?.path ?? null;
  } catch {
    return null; // no TabLogs dir yet
  }
}

async function state(): Promise<TabsState> {
  const log = lastLog();
  try {
    await getJson("/json/version");
    const pages = ((await getJson("/json/list")) as { type?: string; discarded?: unknown }[]).filter((t) => t.type === "page");
    if (!pages.length) return { relay: true, extension: false, tabs: null, hibernated: null, lastLog: log };
    return { relay: true, extension: true, tabs: pages.length, hibernated: pages.filter((t) => t.discarded === true || t.discarded === "true").length, lastLog: log };
  } catch {
    return { relay: false, extension: false, tabs: null, hibernated: null, lastLog: log };
  }
}

export async function tabsRoute(req: Request, url: URL): Promise<Response | undefined> {
  if (!url.pathname.startsWith("/api/tabs")) return undefined;
  try {
    if (url.pathname === "/api/tabs" && req.method === "GET") return Response.json(await state());
    if (url.pathname === "/api/tabs/open-log" && req.method === "POST") {
      const path = lastLog();
      if (!path) return Response.json({ ok: false }, { status: 404 });
      Bun.spawn(["explorer.exe", path], { stdio: ["ignore", "ignore", "ignore"] }).unref(); // explorer exits 1 on success: ignore the code
      return Response.json({ ok: true });
    }
    return new Response("not found", { status: 404 });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 });
  }
}
