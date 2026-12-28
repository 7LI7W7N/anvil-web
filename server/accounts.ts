// Add an Anthropic account: drives `omp login anthropic` with piped stdio. The browser callback finishes it on this
// machine; from another device the user pastes the final redirect URL or code, which is written to its stdin.
import type { LoginStart, LoginStatus } from "../src/lib/protocol";
import { readJson, str } from "../src/lib/util";
import { invalidateActivityAccounts } from "./activity";
import { invalidateUsage, ompPath } from "./cli";

const TIMEOUT_MS = 10 * 60_000;
const MAX_BUFFER = 8_000;
const MAX_INPUT = 4_000;

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** Pulls the sign-in URL and the this-machine shortcut out of `omp login` output. */
export function parseLogin(text: string): { url?: string; local?: string } {
  const clean = text.replace(ANSI, "");
  const url = /^\s*(https:\/\/\S+)\s*$/m.exec(clean)?.[1];
  const local = /Local shortcut[^\n]*?:\s*(http:\/\/(?:localhost|127\.0\.0\.1)[^\s]*)/i.exec(clean)?.[1];
  return { ...(url && { url }), ...(local && { local }) };
}

type Login = {
  id: string;
  proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
  buf: string;
  state: LoginStatus["state"];
  message: string;
  timer: ReturnType<typeof setTimeout>;
};

let current: Login | undefined;

const bad = (msg: string, status = 400) => new Response(msg, { status });

async function pump(l: Login, stream: ReadableStream<Uint8Array>) {
  const dec = new TextDecoder();
  for await (const chunk of stream) l.buf = (l.buf + dec.decode(chunk, { stream: true })).slice(-MAX_BUFFER);
}

function start(): Login {
  const proc = Bun.spawn([ompPath(), "login", "anthropic"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const l: Login = { id: crypto.randomUUID(), proc, buf: "", state: "waiting", message: "Waiting for browser sign-in", timer: setTimeout(() => proc.kill(), TIMEOUT_MS) };
  void pump(l, proc.stdout);
  void pump(l, proc.stderr);
  void proc.exited.then((code) => {
    clearTimeout(l.timer);
    if (l.state !== "waiting") return;
    if (code === 0) {
      l.state = "done";
      l.message = "Account added";
      invalidateUsage();
      invalidateActivityAccounts();
    } else {
      l.state = "failed";
      const lines = l.buf.replace(ANSI, "").trim().split("\n");
      l.message = (lines.at(-1) ?? "").slice(0, 200) || `Login exited ${code}`;
    }
  });
  return l;
}

function stop(l: Login, message: string) {
  if (l.state === "waiting") (l.state = "failed"), (l.message = message);
  clearTimeout(l.timer);
  l.proc.kill();
}

async function until(l: Login, ms: number): Promise<{ url?: string; local?: string }> {
  const end = Date.now() + ms;
  for (;;) {
    const p = parseLogin(l.buf);
    if ((p.url && p.local) || l.state !== "waiting" || Date.now() > end) return p;
    await Bun.sleep(100);
  }
}

export async function accountsRoute(req: Request, url: URL): Promise<Response | undefined> {
  const p = url.pathname;
  if (p === "/api/accounts/login" && req.method === "POST") {
    const body = await readJson(req);
    if (body.provider !== "anthropic") return bad("only anthropic is supported");
    if (current?.state === "waiting") return bad("a login is already in progress", 409);
    let l: Login;
    try {
      l = current = start();
    } catch (e) {
      return bad(e instanceof Error ? e.message : String(e), 500);
    }
    // the shortcut line follows the URL a moment later; wait briefly for both
    const found = await until(l, 8_000);
    if (!found.url) {
      stop(l, "omp did not print a sign-in URL");
      return bad("omp did not print a sign-in URL", 502);
    }
    const out: LoginStart = { id: l.id, url: found.url, ...(found.local && { local: found.local }) };
    return Response.json(out);
  }

  const m = /^\/api\/accounts\/login\/([\w-]+)(\/code)?$/.exec(p);
  if (!m) return undefined;
  const l = current;
  if (!l || l.id !== m[1]) return bad("unknown login", 404);

  if (!m[2] && req.method === "GET") {
    const out: LoginStatus = { state: l.state, message: l.message };
    return Response.json(out);
  }
  if (!m[2] && req.method === "DELETE") {
    stop(l, "Cancelled");
    return Response.json({ ok: true });
  }
  if (m[2] && req.method === "POST") {
    const input = str((await readJson(req)).input)?.trim();
    if (!input || input.length > MAX_INPUT || /[\r\n]/.test(input)) return bad("invalid input");
    if (l.state !== "waiting") return bad("login is not waiting", 409);
    l.proc.stdin.write(input + "\n");
    await l.proc.stdin.flush();
    return Response.json({ ok: true });
  }
  return undefined;
}
