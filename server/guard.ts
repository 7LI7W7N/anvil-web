// Request guard for /api and /ws. Two listeners share the routes: a loopback-only one and the Tailscale Serve target.
// Serve forwards the client's Host unchanged, so the listener (not Host) decides which rules apply.
export type Tailnet = { host: string; owner: string };
export type GuardOpts = { kind: "local" | "tailnet"; port: number; tailnet?: Tailnet };

const noTls = (h: string) => h.toLowerCase().replace(/:443$/, "");

export function guard(req: Request, { kind, port, tailnet }: GuardOpts): boolean {
  const h = req.headers;
  const host = noTls(h.get("host") ?? "");
  if (kind === "local") {
    // Anything Tailscale Serve adds means the request did not come from this machine.
    if (h.has("x-forwarded-for") || [...h.keys()].some((k) => k.startsWith("tailscale-"))) return false;
    if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host)) return false;
  } else if (!tailnet || host !== tailnet.host || h.get("tailscale-user-login") !== tailnet.owner) return false;
  const site = h.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return false;
  const origin = h.get("origin");
  if (origin !== null) {
    try {
      return noTls(new URL(origin).host) === host;
    } catch {
      return false; // includes "null"
    }
  }
  return req.method === "GET" || req.method === "HEAD";
}
