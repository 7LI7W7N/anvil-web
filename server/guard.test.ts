import { expect, test } from "bun:test";
import { guard, type GuardOpts } from "./guard";

const tailnet = { host: "box.tail1.ts.net", owner: "me@example.com" };
const local: GuardOpts = { kind: "local", port: 4141 };
const tail: GuardOpts = { kind: "tailnet", port: 4142, tailnet };
const req = (headers: Record<string, string>, method = "GET") => new Request("http://x/api/info", { method, headers });
const L = { host: "localhost:4141" };
const T = { host: tailnet.host, "tailscale-user-login": tailnet.owner };

const cases: [string, Request, GuardOpts, boolean][] = [
  ["loopback ok", req(L), local, true],
  ["loopback 127.0.0.1 ok", req({ host: "127.0.0.1:4141" }), local, true],
  ["loopback with X-Forwarded-For", req({ ...L, "x-forwarded-for": "100.1.1.1" }), local, false],
  ["loopback with Tailscale-* header", req({ ...L, "tailscale-user-login": tailnet.owner }), local, false],
  ["loopback foreign Host", req({ host: "evil.example:4141" }), local, false],
  ["loopback wrong port", req({ host: "localhost:9999" }), local, false],
  ["tailnet without login", req({ host: tailnet.host }), tail, false],
  ["tailnet wrong login", req({ host: tailnet.host, "tailscale-user-login": "other@example.com" }), tail, false],
  ["tailnet owner ok", req(T), tail, true],
  ["tailnet owner, :443 Host ok", req({ ...T, host: `${tailnet.host}:443` }), tail, true],
  ["tailnet foreign Host", req({ ...T, host: "localhost:4142" }), tail, false],
  ["tailnet identity unknown", req(T), { kind: "tailnet", port: 4142 }, false],
  ["cross-site", req({ ...L, "sec-fetch-site": "cross-site" }), local, false],
  ["same-origin fetch", req({ ...L, "sec-fetch-site": "same-origin" }), local, true],
  ["Origin matches", req({ ...L, origin: "http://localhost:4141" }, "POST"), local, true],
  ["Origin mismatch", req({ ...L, origin: "http://evil.example" }), local, false],
  ["Origin null", req({ ...L, origin: "null" }), local, false],
  ["Origin-less POST", req(L, "POST"), local, false],
];

test.each(cases)("%s", (_name, r, opts, ok) => expect(guard(r, opts)).toBe(ok));
