// Client store for the server-persisted to-do list (server/todos.ts) plus the Pomodoro's "focusing on" pick.
// Optimistic: every action edits the list at once, then the server's answer replaces it; a failure rolls back and toasts.
import { useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import type { Todo } from "../lib/protocol";
import { errText } from "../lib/util";

const POLL_MS = 15_000;
const TEMP = "tmp_";

type State = { todos: readonly Todo[]; loaded: boolean; failed: boolean };

let state: State = { todos: [], loaded: false, failed: false };
const subs = new Set<() => void>();
/** Writes in flight: a refresh landing mid-write would put the server's older list over the optimistic one. */
let pending = 0;
/** A write failed and rolled back: refetch once the writes in flight settle, in case the rollback overwrote a concurrent one. */
let stale = false;
let seq = 0;

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const f of subs) f();
}

export async function refreshTodos(): Promise<void> {
  if (pending > 0) return;
  try {
    const todos = await api.todos();
    if (pending === 0) set({ todos, loaded: true, failed: false });
  } catch {
    set({ failed: true });
  }
}

/** Optimistic write. `next` is the list shown at once; `send` returns the server's list. */
async function write(label: string, next: (todos: readonly Todo[]) => readonly Todo[], send: () => Promise<Todo[]>): Promise<void> {
  const before = state.todos;
  set({ todos: next(before) });
  pending++;
  try {
    const todos = await send();
    if (pending === 1) set({ todos, failed: false });
  } catch (e) {
    stale = true;
    set({ todos: before });
    toast({ title: `Could not ${label}`, description: errText(e), tone: "error" });
  } finally {
    pending--;
    if (pending === 0 && stale) {
      stale = false;
      void refreshTodos();
    }
  }
}

const isTemp = (id: string) => id.startsWith(TEMP);

export const todoActions = {
  add: (text: string) => {
    const todo: Todo = { id: `${TEMP}${++seq}`, text, done: false, created: Date.now() };
    return write("add the to-do", (l) => [...l, todo], () => api.addTodo(text));
  },
  setDone: (id: string, done: boolean) => {
    if (isTemp(id)) return;
    return write("update the to-do", (l) => l.map((t) => (t.id === id ? { ...t, done } : t)), () => api.patchTodo(id, { done }));
  },
  rename: (id: string, text: string) => {
    if (isTemp(id)) return;
    return write("rename the to-do", (l) => l.map((t) => (t.id === id ? { ...t, text } : t)), () => api.patchTodo(id, { text }));
  },
  remove: (id: string) => {
    if (isTemp(id)) return;
    return write("delete the to-do", (l) => l.filter((t) => t.id !== id), () => api.deleteTodo(id));
  },
  /** `ids` is the complete new order. */
  reorder: (ids: string[]) => {
    if (ids.some(isTemp)) return;
    return write(
      "reorder the to-dos",
      (l) => {
        const byId = new Map(l.map((t) => [t.id, t]));
        return ids.flatMap((id) => byId.get(id) ?? []);
      },
      () => api.reorderTodos(ids),
    );
  },
  clearDone: () => write("clear done to-dos", (l) => l.filter((t) => !t.done), () => api.clearDoneTodos()),
};

let timer: number | undefined;
const refreshIfVisible = () => {
  if (!document.hidden) void refreshTodos();
};

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  if (subs.size === 1) {
    void refreshTodos();
    timer = window.setInterval(refreshIfVisible, POLL_MS);
    window.addEventListener("focus", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
  }
  return () => {
    subs.delete(cb);
    if (subs.size === 0) {
      clearInterval(timer);
      window.removeEventListener("focus", refreshIfVisible);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    }
  };
}

/** Live to-do list: polled every 15 s while the page is visible, refetched on focus. */
export function useTodos(): State {
  return useSyncExternalStore(subscribe, () => state);
}

// ── Pomodoro focus target ──────────────────────────────────────────────────────────────────────────────────────────

const TARGET_KEY = "anvil.focus.target";
let target: string | null = (() => {
  try {
    return localStorage.getItem(TARGET_KEY);
  } catch {
    return null;
  }
})();
const targetSubs = new Set<() => void>();

/** The to-do the Pomodoro is focusing on (id), or null. Saved on this device. */
export function setFocusTarget(id: string | null): void {
  target = id;
  try {
    if (id) localStorage.setItem(TARGET_KEY, id);
    else localStorage.removeItem(TARGET_KEY);
  } catch {}
  for (const f of targetSubs) f();
}

export function useFocusTarget(): string | null {
  return useSyncExternalStore(
    (cb) => (targetSubs.add(cb), () => targetSubs.delete(cb)),
    () => target,
  );
}
