import { expect, test } from "bun:test";
import { mcpRoute, mcpStatus } from "./mcp";
import type { Call } from "./mcp-tools";

const SECRET = "test-secret";
const call: Call = async () => ({});
const auth = { authorization: `Bearer ${SECRET}` };
const post = (body: unknown, headers: Record<string, string> = auth) => mcpRoute(new Request("http://127.0.0.1/mcp", { method: "POST", headers, body: JSON.stringify(body) }), call, [], SECRET);

type Reply = { result: { protocolVersion?: string; tools?: { name: string; annotations: { readOnlyHint: boolean } }[]; isError?: boolean }; error: { code: number } };
const rpc = (method: string, params?: unknown) => post({ jsonrpc: "2.0", id: 1, method, params }).then((r) => r.json() as Promise<Reply>);

test("initialize echoes a supported protocol version, else falls back", async () => {
  expect((await rpc("initialize", { protocolVersion: "2025-03-26" })).result.protocolVersion).toBe("2025-03-26");
  expect((await rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion).toBe("2025-06-18");
});

test("tools/list has search_sessions, flags reads, offers no delete", async () => {
  const tools = (await rpc("tools/list")).result.tools ?? [];
  expect(tools.find((t) => t.name === "search_sessions")?.annotations.readOnlyHint).toBe(true);
  expect(tools.find((t) => t.name === "update_session")?.annotations.readOnlyHint).toBe(false);
  expect(tools.some((t) => /delete|remove/.test(t.name))).toBe(false);
});

test("unknown method is -32601, bad JSON is -32700", async () => {
  expect((await rpc("nope")).error.code).toBe(-32601);
  const r = await mcpRoute(new Request("http://127.0.0.1/mcp", { method: "POST", headers: auth, body: "{" }), call, [], SECRET);
  expect(((await r.json()) as Reply).error.code).toBe(-32700);
});

test("tools/call checks required args and reports tool errors in-band", async () => {
  expect((await rpc("tools/call", { name: "read_session", arguments: {} })).error.code).toBe(-32602);
  expect((await rpc("tools/call", { name: "update_session", arguments: { id: "x" } })).result.isError).toBe(true);
});

test("notification gets 202", async () => {
  expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
});

test("missing or wrong token is 401, Origin header is 403, GET is 405", async () => {
  expect((await post({}, {})).status).toBe(401);
  expect((await post({}, { authorization: "Bearer nope" })).status).toBe(401);
  expect((await post({}, { ...auth, origin: "http://evil.example" })).status).toBe(403);
  expect((await mcpRoute(new Request("http://127.0.0.1/mcp"), call, [], SECRET)).status).toBe(405);
});

test("calls are logged and the config (token) is withheld off loopback", async () => {
  await rpc("tools/call", { name: "coding_plan", arguments: {} });
  expect(mcpStatus(call, [], false).calls.some((c) => c.tool === "coding_plan" && c.ok)).toBe(true);
  expect(mcpStatus(call, [], false).config).toBeNull();
});
