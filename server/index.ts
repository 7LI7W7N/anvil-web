import { isAbsolute } from "node:path";
import type { ServerWebSocket } from "bun";
import { guard, type Tailnet } from "./guard";
import { isRec, readJson, str } from "../src/lib/util";
import index from "../src/index.html";
import type { ClientMsg, Folder, Info, RpcFrame, ServerMsg } from "../src/lib/protocol";
import { getRoles, getUsage, listModels, ompVersion, setRole } from "./cli";
import { isDir, listFiles } from "./files";
import { assignFolder, cleanDefaults, folderState } from "./folders";
import { Hub, learnedProtocol, type SpawnOpts } from "./rpc";
import { libraryRoute, threadFolderId, warmIndex } from "./library";
import { githubRoute } from "./github";
import { calendarRoute, startCalendar } from "./calendar";
import { codingRoute, startCoding } from "./coding";
import { activityRoute } from "./activity";
import { localRoute } from "./local";
import { tabsRoute } from "./tabs";
import { skillsRoute } from "./skills";
import { accountsRoute } from "./accounts";
import { todosRoute } from "./todos";
import { fsRoute, isKnownCwd } from "./workspace";
import { isMeetingCwd, meetingsRoute } from "./meetings";
import { mcpRoute, mcpStatus } from "./mcp";
import { chatTools } from "./mcp-chat";
import type { Call } from "./mcp-tools";
import { pwaRoutes } from "./pwa";
import { dropPresence, forgetReply, onChildFrame, pushRoute, setPresence } from "./push";
import { HOME, listProjects, listSessions, normPath, readTranscript, sessionPathInside } from "./scan";
import { sessionHeld, startTerminalWatch, takeOver, terminalList } from "./terminal";

const port = Number(process.env.PORT ?? 4141);
const MAX_JSON = 1024 * 1024;
const clients = new Set<ServerWebSocket<unknown>>();

function broadcast(msg: ServerMsg): void {
  const s = JSON.stringify(msg);
  for (const ws of clients) ws.send(s);
}

const hub = new Hub({
  live: (sessions) => broadcast({ t: "live", sessions }),
  frame: (key, frame) => {
    broadcast({ t: "frame", key, frame });
    onChildFrame(key, frame, hub.get(key)?.info());
  },
  exit: (key, code, stderr) => (forgetReply(key), broadcast({ t: "exit", key, code, stderr: stderr || undefined })),
});

// Tailnet identity: this machine's DNS name and the owner's login. Tailscale missing or logged out → the tailnet listener
// rejects everything; it is retried lazily, at most every 30 s, when a tailnet request arrives.
let tailnet: Tailnet | undefined;
let tailnetLookup: Promise<Tailnet | undefined> | undefined;
const tailnetId = (): Promise<Tailnet | undefined> | Tailnet | undefined => {
  if (tailnet) return tailnet;
  // concurrent requests share one lookup; a failed one may be retried after 30 s
  tailnetLookup ??= lookupTailnet().finally(() => setTimeout(() => (tailnetLookup = undefined), tailnet ? 0 : 30_000).unref());
  return tailnetLookup;
};
async function lookupTailnet(): Promise<Tailnet | undefined> {
  try {
    const p = Bun.spawn(["tailscale", "status", "--json"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 5000 });
    const s: unknown = JSON.parse(await new Response(p.stdout).text());
    const self = isRec(s) && isRec(s.Self) ? s.Self : undefined;
    const user = isRec(s) && isRec(s.User) && self ? s.User[String(self.UserID)] : undefined;
    const host = str(self?.DNSName)?.replace(/\.$/, "").toLowerCase();
    const owner = isRec(user) ? str(user.LoginName) : undefined;
    if (host && owner) tailnet = { host, owner };
  } catch {
    // handled below
  }
  if (!tailnet) console.warn("tailscale identity unavailable: tailnet access is off");
  return tailnet;
}
await tailnetId();

const bad = (msg: string, status = 400) => new Response(msg, { status });

/** Large JSON answers (the library list is ~170 KB) go out gzipped when the client accepts it; Bun does not compress on its own. */
async function gzipJson(req: Request, res: Response): Promise<Response> {
  if (res.status !== 200 || res.headers.has("content-encoding") || !res.headers.get("content-type")?.startsWith("application/json") || !req.headers.get("accept-encoding")?.includes("gzip")) return res;
  const body = await res.arrayBuffer();
  if (body.byteLength < 2048) return new Response(body, res);
  const headers = new Headers(res.headers);
  headers.set("content-encoding", "gzip");
  headers.append("vary", "accept-encoding");
  headers.delete("content-length");
  return new Response(Bun.gzipSync(body), { status: 200, headers });
}

async function api(req: Request, url: URL): Promise<Response> {
  const p = url.pathname;
  const q = url.searchParams;
  const lib = await libraryRoute(req, url, hub);
  if (lib) return lib;
  const fs = await fsRoute(req, url, hub);
  if (fs) return fs;
  const gh = await githubRoute(req, url); if (gh) return gh;
  const cal = await calendarRoute(req, url); if (cal) return cal;
  const cd = await codingRoute(req, url); if (cd) return cd;
  const ac = await activityRoute(req, url); if (ac) return ac;
  const mt = await meetingsRoute(req, url); if (mt) return mt;
  const lm = await localRoute(req, url); if (lm) return lm;
  const tb = await tabsRoute(req, url); if (tb) return tb;
  const sk = await skillsRoute(req, url); if (sk) return sk;
  const ax = await accountsRoute(req, url); if (ax) return ax;
  const pu = await pushRoute(req, url); if (pu) return pu;
  const td = await todosRoute(req, url); if (td) return td;
  if (p === "/api/terminal/takeover" && req.method === "POST") {
    const path = str((await readJson(req)).path);
    if (!path) return bad("path required");
    try {
      await takeOver(path);
      broadcast({ t: "terminal", sessions: terminalList() });
      return Response.json({ ok: true });
    } catch (e) {
      return bad(e instanceof Error ? e.message : String(e), 409);
    }
  }
  if (p === "/api/roles" && req.method === "PUT") {
    const { role, selector } = await readJson(req);
    const ok = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200 && !/\s/.test(v);
    if (!ok(role) || !ok(selector)) return bad("role and selector must be non-empty strings without whitespace");
    return Response.json(await setRole(role, selector));
  }
  if (req.method !== "GET") return bad("method not allowed", 405);
  switch (p) {
    case "/api/info":
      return Response.json({ ompVersion: await ompVersion(), protocolVersion: learnedProtocol, home: HOME } satisfies Info);
    case "/api/live":
      return Response.json(hub.list());
    case "/api/projects":
      return Response.json(await listProjects());
    case "/api/sessions":
      return Response.json(await listSessions(q.get("cwd") ?? undefined));
    case "/api/transcript": {
      const path = sessionPathInside(q.get("path") ?? "");
      if (!path) return bad("path must be a session file inside ~/.omp/agent/sessions");
      const t = await readTranscript(path);
      return t ? Response.json(t) : bad("not a session file");
    }
    case "/api/models":
      return Response.json(await listModels());
    case "/api/roles":
      return Response.json(await getRoles());
    case "/api/usage":
      return Response.json(await getUsage());
    case "/api/files": {
      const cwd = q.get("cwd") ?? "";
      if (!isDir(cwd)) return bad("cwd must be an existing directory");
      return (await isKnownCwd(cwd, hub)) ? Response.json(await listFiles(cwd)) : bad("cwd is not a known session directory", 403);
    }
    default:
      return bad("not found", 404);
  }
}

async function onOpen(ws: ServerWebSocket<unknown>, m: Extract<ClientMsg, { t: "open" }>): Promise<void> {
  const send = (msg: ServerMsg): void => void (ws.readyState === 1 && ws.send(JSON.stringify(msg)));
  try {
    if (typeof m.cwd !== "string" || !isAbsolute(m.cwd) || !isDir(m.cwd)) throw new Error("cwd must be an existing absolute directory");
    if (m.ephemeral && m.resume !== undefined) throw new Error("ephemeral cannot be combined with resume");
    let resume: string | undefined;
    if (m.resume !== undefined) {
      resume = sessionPathInside(m.resume);
      if (!resume) throw new Error("resume must be a session file inside ~/.omp/agent/sessions");
    }
    if (m.ephemeral !== undefined && typeof m.ephemeral !== "boolean") throw new Error("ephemeral must be a boolean");
    const given = cleanDefaults({ model: m.model, thinking: m.thinking, approvalMode: m.approvalMode });
    const { folders } = folderState();
    let folder: Folder | undefined;
    if (m.folderId !== undefined) {
      folder = folders.find((f) => f.id === m.folderId);
      if (!folder) throw new Error("unknown folder");
    }
    let opts: SpawnOpts;
    let resumeId: string | undefined;
    if (resume) {
      // omp restores model and thinking from the file; only the session's own folder adds approvalMode
      const own = (await listSessions()).find((s) => normPath(s.path) === normPath(resume));
      resumeId = own?.id;
      // another process (a terminal omp) holding the session would make omp copy it into a new file: refuse
      if (own && !hub.list().some((l) => l.sessionId === own.id) && (await sessionHeld(own.id)))
        throw new Error("This chat is open in another omp process (a terminal). Close it there first, or watch it here.");
      const folderId = own && (await threadFolderId(own.id));
      const ownFolder = folderId ? folders.find((f) => f.id === folderId) : undefined;
      opts = { ...given, approvalMode: given.approvalMode ?? ownFolder?.defaults?.approvalMode };
    } else opts = { ...folder?.defaults, ...given, ephemeral: m.ephemeral };
    const meeting = resume !== undefined && isMeetingCwd(m.cwd);
    const child = hub.spawn(m.cwd, resume, meeting ? { ...opts, extraArgs: ["--no-tools", "--no-extensions"] } : opts, resumeId);
    await child.start();
    if (folder && !resume && !child.ephemeral && child.sessionId) await assignFolder(child.sessionId, folder.id);
    send({ t: "opened", reqId: m.reqId, key: child.key });
  } catch (e) {
    send({ t: "error", reqId: m.reqId, error: e instanceof Error ? e.message : String(e) });
  }
}

async function onMessage(ws: ServerWebSocket<unknown>, raw: string): Promise<void> {
  const send = (msg: ServerMsg): void => void ws.send(JSON.stringify(msg));
  let m: ClientMsg;
  try {
    m = JSON.parse(raw) as ClientMsg;
    if (typeof m !== "object" || m === null || typeof m.t !== "string") throw new Error();
  } catch {
    return send({ t: "error", error: "malformed message" });
  }
  switch (m.t) {
    case "hello":
      send({ t: "terminal", sessions: terminalList() });
      return send({ t: "live", sessions: hub.list() });
    case "open":
      return onOpen(ws, m);
    case "cmd": {
      const child = hub.get(m.key);
      if (!child) return send({ t: "res", key: m.key, reqId: m.reqId, ok: false, error: "no such session" });
      if (typeof m.cmd !== "object" || m.cmd === null || typeof m.cmd.type !== "string") return send({ t: "res", key: m.key, reqId: m.reqId, ok: false, error: "malformed cmd" });
      const r = await child.command(m.cmd);
      return send({ t: "res", key: m.key, reqId: m.reqId, ok: r.ok, data: r.data, error: r.error });
    }
    case "ui":
      return hub.get(m.key)?.sendUi(m.response as RpcFrame);
    case "close":
      return void hub.get(m.key)?.close();
    case "presence":
      return setPresence(ws, typeof m.key === "string" ? m.key : undefined, m.visible === true);
    default:
      return send({ t: "error", error: "unknown message type" });
  }
}

const mcpCall: Call = async (method, path, body) => {
  const r = new Request(`http://127.0.0.1:${port}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await api(r, new URL(r.url));
  if (!res.ok) throw new Error(await res.text());
  return res.json();
};

const allowed = async (req: Request, srv: Bun.Server<undefined>): Promise<boolean> => {
  const kind = srv.port === port ? "local" : "tailnet";
  return guard(req, { kind, port, tailnet: kind === "tailnet" ? await tailnetId() : undefined });
};

const serveOpts = {
  hostname: "127.0.0.1",
  // Bun's development server blocks any Host but localhost ("Blocked: Host header does not match the dev server"), which
  // breaks the Tailscale URL, so it is opt-in (ANVIL_HMR=1, for UI work on localhost only).
  development: process.env.ANVIL_HMR === "1",
  maxRequestBodySize: 64 * 1024 * 1024, // just above MAX_CLIP (audio uploads); JSON routes are capped lower below
  idleTimeout: 255, // seconds, Bun's maximum: the websocket and long uploads outlive the 10 s default
  routes: {
    "/api/*": async (req: Request, srv: Bun.Server<undefined>) => {
      if (!(await allowed(req, srv))) return bad("forbidden", 403);
      // ponytail: JSON bodies capped by Content-Length only (browsers always send it); a chunked client is still bounded by maxRequestBodySize. Stream-count if that matters.
      const path = new URL(req.url).pathname;
      if (path !== "/api/transcribe" && Number(req.headers.get("content-length") ?? 0) > MAX_JSON) return bad("request body too large", 413);
      if (path === "/api/mcp" && req.method === "GET") return Response.json(mcpStatus(mcpCall, chatTools(hub), srv.port === port));
      const res = await api(req, new URL(req.url)).catch((e) => bad(e instanceof Error ? e.message : String(e), 500));
      return gzipJson(req, res);
    },
    // Loopback only; the bearer token (not the browser guard) authenticates. Calls go straight to api(), so tools get the same routes the UI uses.
    "/mcp": async (req: Request, srv: Bun.Server<undefined>) => {
      if (srv.port !== port) return bad("not found", 404);
      if (Number(req.headers.get("content-length") ?? 0) > MAX_JSON) return bad("request body too large", 413);
      return mcpRoute(req, mcpCall, chatTools(hub));
    },
    "/ws": async (req: Request, srv: Bun.Server<undefined>) => {
      if (!(await allowed(req, srv))) return bad("forbidden", 403);
      return srv.upgrade(req) ? undefined : bad("websocket upgrade failed");
    },
    ...pwaRoutes,
    // ponytail: Bun cannot wrap an HTML-bundle route, so the static shell is unguarded. Safe: it is the same public bundle for everyone and holds no secrets or state; all data lives under /api and /ws, which are guarded. Add a guard if the shell ever embeds per-user data.
    "/*": index,
  },
  websocket: {
    open: (ws: ServerWebSocket<unknown>) => void clients.add(ws),
    close: (ws: ServerWebSocket<unknown>) => {
      clients.delete(ws);
      dropPresence(ws);
    },
    message: (ws: ServerWebSocket<unknown>, data: string | Buffer) => void onMessage(ws, typeof data === "string" ? data : data.toString()),
  },
};

const server = Bun.serve({ ...serveOpts, port });
const tailnetServer = Bun.serve({ ...serveOpts, port: port + 1 });

startTerminalWatch({ clients: () => clients.size, anvilOwned: () => hub.owned(), onChange: (sessions) => broadcast({ t: "terminal", sessions }) });
// ANVIL_PREVIEW=1 runs a second copy for UI work: it must not write calendar blocks, account priorities or reminders.
if (process.env.ANVIL_PREVIEW !== "1") {
  startCalendar();
  startCoding();
}

// A stray rejection or exception in one chat's handler must not take every live chat down with it.
process.on("unhandledRejection", (e) => console.error("unhandledRejection:", e));
process.on("uncaughtException", (e) => console.error("uncaughtException:", e));

const stop = () => hub.killAll();
process.on("exit", stop);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (stop(), process.exit(0)));

void warmIndex().catch(() => undefined);
console.log(`anvil-web on http://${server.hostname}:${server.port} (loopback), http://${tailnetServer.hostname}:${tailnetServer.port} (tailscale serve target)`);
