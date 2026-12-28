// Anvil-owned to-do list: ~/.omp/agent/anvil-web/todos.json (override: ANVIL_TODOS_FILE). Shared by desktop and phone.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Todo } from "../src/lib/protocol";
import { isRec, readJson } from "../src/lib/util";
import { writeAtomic } from "./files";
import { HttpError } from "./folders";
import { HOME } from "./scan";

const FILE = process.env.ANVIL_TODOS_FILE ?? join(HOME, ".omp", "agent", "anvil-web", "todos.json");
const MAX_TEXT = 500;
const MAX_TODOS = 1000;

let list: Todo[] | undefined;
/** mtime of the file `list` came from: another Anvil server (or a hand edit) changing it forces a reload. */
let loadedMtime = -1;
let queue: Promise<unknown> = Promise.resolve();

const isTodo = (v: unknown): v is Todo => isRec(v) && typeof v.id === "string" && typeof v.text === "string" && typeof v.done === "boolean" && typeof v.created === "number";

function load(): Todo[] {
  const mtime = existsSync(FILE) ? statSync(FILE).mtimeMs : 0;
  if (list && mtime === loadedMtime) return list;
  loadedMtime = mtime;
  if (!mtime) return (list = []);
  try {
    const v: unknown = JSON.parse(readFileSync(FILE, "utf8"));
    if (!isRec(v) || !Array.isArray(v.todos)) throw new Error("no todos array");
    list = v.todos.filter(isTodo).map((t) => ({ id: t.id, text: t.text, done: t.done, created: t.created }));
  } catch {
    // keep the evidence; start empty
    try {
      renameSync(FILE, `${FILE}.corrupt-${Date.now()}`);
    } catch {
      // cannot move it: next write would overwrite, but nothing better to do
    }
    list = [];
  }
  return list;
}

function save(next: Todo[]): void {
  mkdirSync(dirname(FILE), { recursive: true });
  writeAtomic(FILE, JSON.stringify({ version: 1, todos: next }, null, 2));
  loadedMtime = statSync(FILE).mtimeMs;
}

/** Serialised read-modify-write. `fn` validates and returns the new list (throw HttpError to abort). */
function mutate(fn: (todos: Todo[]) => Todo[]): Promise<Todo[]> {
  const run = async () => {
    const next = fn(load().map((t) => ({ ...t })));
    save(next);
    return (list = next);
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

/** Trimmed text of 1..500 characters. Throws HttpError 400. */
export function cleanText(v: unknown): string {
  const t = typeof v === "string" ? v.trim() : "";
  if (t.length < 1 || t.length > MAX_TEXT) throw new HttpError(400, `text must be 1..${MAX_TEXT} characters`);
  return t;
}

export const listTodos = (): Todo[] => load();

export const addTodo = (text: unknown): Promise<Todo[]> =>
  mutate((todos) => {
    const t = cleanText(text);
    if (todos.length >= MAX_TODOS) throw new HttpError(409, `at most ${MAX_TODOS} to-dos; clear some first`);
    return [...todos, { id: `t_${crypto.randomUUID().slice(0, 8)}`, text: t, done: false, created: Date.now() }];
  });

export const patchTodo = (id: string, patch: { text?: unknown; done?: unknown }): Promise<Todo[]> =>
  mutate((todos) => {
    const t = todos.find((x) => x.id === id);
    if (!t) throw new HttpError(404, "unknown to-do");
    if (patch.text === undefined && patch.done === undefined) throw new HttpError(400, "text or done required");
    if (patch.done !== undefined && typeof patch.done !== "boolean") throw new HttpError(400, "done must be a boolean");
    if (patch.text !== undefined) t.text = cleanText(patch.text);
    if (patch.done !== undefined) t.done = patch.done;
    return todos;
  });

export const deleteTodo = (id: string): Promise<Todo[]> =>
  mutate((todos) => {
    if (!todos.some((x) => x.id === id)) throw new HttpError(404, "unknown to-do");
    return todos.filter((x) => x.id !== id);
  });

/** `ids` first, in that order; to-dos it does not name (added meanwhile elsewhere) keep their order after them; unknown ids are ignored. */
export const setTodoOrder = (ids: unknown): Promise<Todo[]> =>
  mutate((todos) => {
    if (!Array.isArray(ids) || ids.length > MAX_TODOS * 2 || !ids.every((x) => typeof x === "string")) throw new HttpError(400, "ids must be a string array");
    const byId = new Map(todos.map((t) => [t.id, t]));
    const first: Todo[] = [];
    for (const id of ids as string[]) {
      const t = byId.get(id);
      if (t) {
        first.push(t);
        byId.delete(id);
      }
    }
    return [...first, ...byId.values()];
  });

export const clearDone = (): Promise<Todo[]> => mutate((todos) => todos.filter((t) => !t.done));

export async function todosRoute(req: Request, url: URL): Promise<Response | undefined> {
  const p = url.pathname;
  if (p !== "/api/todos" && !p.startsWith("/api/todos/")) return undefined;
  try {
    if (p === "/api/todos") {
      if (req.method === "GET") return Response.json(listTodos());
      if (req.method === "POST") return Response.json(await addTodo((await readJson(req)).text));
    } else if (p === "/api/todos/order") {
      if (req.method === "PUT") return Response.json(await setTodoOrder((await readJson(req)).ids));
    } else if (p === "/api/todos/clear-done") {
      if (req.method === "POST") return Response.json(await clearDone());
    } else {
      const id = decodeURIComponent(p.slice("/api/todos/".length));
      if (req.method === "PATCH") return Response.json(await patchTodo(id, await readJson(req)));
      if (req.method === "DELETE") return Response.json(await deleteTodo(id));
    }
    return new Response("method not allowed", { status: 405 });
  } catch (e) {
    if (e instanceof HttpError) return new Response(e.message, { status: e.status });
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 });
  }
}
