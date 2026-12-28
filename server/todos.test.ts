import { expect, test } from "bun:test";
import { existsSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Todo } from "../src/lib/protocol";

const FILE = join(tmpdir(), `anvil-todos-test-${process.pid}.json`);
process.env.ANVIL_TODOS_FILE = FILE;
// Dynamic: ANVIL_TODOS_FILE must be set before todos.ts reads it, so the user's real todos.json is never touched.
const { todosRoute } = await import("./todos");

const call = async (method: string, path: string, body?: unknown) => {
  const url = new URL(`http://x${path}`);
  const res = (await todosRoute(new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), url)) as Response;
  return { status: res.status, json: () => res.json() as Promise<Todo[]> };
};
/** Writes the file with a later mtime, the signal that drops the server's cached list. */
const writeFile = (content: string) => {
  writeFileSync(FILE, content);
  const later = new Date(Date.now() + 60_000);
  utimesSync(FILE, later, later);
};
const texts = async () => (await (await call("GET", "/api/todos")).json()).map((t) => t.text);

test("other paths are not ours", async () => {
  const url = new URL("http://x/api/tabs");
  expect(await todosRoute(new Request(url), url)).toBeUndefined();
});

test("add trims and validates text", async () => {
  expect((await call("POST", "/api/todos", { text: "   " })).status).toBe(400);
  expect((await call("POST", "/api/todos", { text: 5 })).status).toBe(400);
  expect((await call("POST", "/api/todos", { text: "x".repeat(501) })).status).toBe(400);
  const ok = await call("POST", "/api/todos", { text: "  write tests  " });
  expect(ok.status).toBe(200);
  const [t] = await ok.json();
  expect(t).toMatchObject({ text: "write tests", done: false });
  expect(typeof t?.id).toBe("string");
  expect((await call("POST", "/api/todos", { text: "x".repeat(500) })).status).toBe(200);
  expect(await texts()).toHaveLength(2);
});

test("patch text and done; rejects bad input and unknown ids", async () => {
  const [a] = await (await call("GET", "/api/todos")).json();
  const id = a?.id ?? "";
  expect((await call("PATCH", `/api/todos/${id}`, {})).status).toBe(400);
  expect((await call("PATCH", `/api/todos/${id}`, { done: "yes" })).status).toBe(400);
  expect((await call("PATCH", `/api/todos/${id}`, { text: "" })).status).toBe(400);
  expect((await call("PATCH", "/api/todos/nope", { done: true })).status).toBe(404);
  const r = await (await call("PATCH", `/api/todos/${id}`, { text: " renamed ", done: true })).json();
  expect(r[0]).toMatchObject({ id, text: "renamed", done: true });
});

test("order: named ids first, unknown ignored, unnamed kept after", async () => {
  await call("POST", "/api/todos", { text: "third" });
  const all = await (await call("GET", "/api/todos")).json();
  const [a, b, c] = all.map((t) => t.id);
  expect((await call("PUT", "/api/todos/order", { ids: "x" })).status).toBe(400);
  expect((await call("PUT", "/api/todos/order", { ids: [1] })).status).toBe(400);
  const r = await (await call("PUT", "/api/todos/order", { ids: [c, "ghost", a] })).json();
  expect(r.map((t) => t.id)).toEqual([c, a, b]);
});

test("clear-done and delete", async () => {
  const before = await (await call("GET", "/api/todos")).json();
  expect(before.filter((t) => t.done)).toHaveLength(1);
  const after = await (await call("POST", "/api/todos/clear-done")).json();
  expect(after).toHaveLength(2);
  expect(after.every((t) => !t.done)).toBe(true);
  const id = after[0]?.id ?? "";
  expect((await call("DELETE", `/api/todos/${id}`)).status).toBe(200);
  expect((await call("DELETE", `/api/todos/${id}`)).status).toBe(404);
  expect(await texts()).toHaveLength(1);
});

test("persists to the file as JSON", async () => {
  expect(JSON.parse(await Bun.file(FILE).text())).toMatchObject({ version: 1, todos: [{ done: false }] });
});

test("corrupt file is quarantined and the list starts empty", async () => {
  writeFile("{not json");
  expect(await texts()).toEqual([]);
  expect(existsSync(FILE)).toBe(false);
  const kept = readdirSync(tmpdir()).filter((f) => f.startsWith(`${basename(FILE)}.corrupt-`));
  expect(kept).toHaveLength(1);
  for (const f of kept) rmSync(join(tmpdir(), f));
  expect((await call("POST", "/api/todos", { text: "fresh" })).status).toBe(200);
  expect(await texts()).toEqual(["fresh"]);
  rmSync(FILE);
});

test("wrong-shaped file entries are dropped", async () => {
  writeFile(JSON.stringify({ todos: [{ id: "a", text: "ok", done: false, created: 1 }, { id: 2 }, "x"] }));
  expect(await texts()).toEqual(["ok"]);
  rmSync(FILE);
});
