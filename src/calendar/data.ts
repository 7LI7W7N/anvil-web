import { useCallback, useEffect, useState } from "react";
import type { CalList, WriteResult } from "./types";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.text()) || `${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

const ev = (id: string) => `/api/calendar/events/${encodeURIComponent(id)}`;

export const calendar = {
  list: (fresh: boolean) => call<CalList>("GET", `/api/calendar?days=14${fresh ? "&fresh=1" : ""}`),
  create: (b: { title: string; start: string; end: string; meet: boolean; description?: string }) => call<WriteResult>("POST", "/api/calendar/events", b),
  update: (id: string, b: { title?: string; start?: string; end?: string; notify: boolean }) => call<WriteResult>("PATCH", ev(id), b),
  remove: (id: string, notify: boolean) => call<WriteResult>("DELETE", ev(id), { notify }),
  rsvp: (id: string, response: "accepted" | "tentative" | "declined", notify: boolean) => call<WriteResult>("POST", `${ev(id)}/rsvp`, { response, notify }),
  answer: (id: string, choice: "ALLOW_ONCE" | "DENY_ONCE") => call<WriteResult>("POST", `/api/calendar/pending/${id}`, { choice }),
  setLead: (lead: number) => call<{ lead: number }>("PUT", "/api/calendar/settings", { lead }),
};

export type Loaded = {
  data: CalList | null;
  error: string;
  loading: boolean;
  reload: (fresh?: boolean) => void;
  /** Like `reload`, but resolves once the new list has landed (or failed). */
  refresh: (fresh?: boolean) => Promise<void>;
};

/** The agenda, re-read every minute while mounted (the server caches for 2 min). `reload(true)` bypasses that cache. */
export function useCalendar(): Loaded {
  const [state, set] = useState<{ data: CalList | null; error: string; loading: boolean }>({ data: null, error: "", loading: true });
  const [n, setN] = useState<{ k: number; fresh: boolean; done?: () => void }>({ k: 0, fresh: false });
  useEffect(() => {
    let live = true;
    const run = (fresh: boolean) =>
      calendar.list(fresh).then(
        (data) => live && set({ data, error: "", loading: false }),
        (e: unknown) => live && set((s) => ({ ...s, error: e instanceof Error ? e.message : String(e), loading: false })),
      );
    set((s) => ({ ...s, loading: true }));
    void run(n.fresh).finally(() => n.done?.());
    const t = setInterval(() => void run(false), 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [n]);
  const refresh = useCallback((fresh = false) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setN((x) => ({ k: x.k + 1, fresh, done: resolve }));
    return promise;
  }, []);
  const reload = useCallback((fresh = false) => void refresh(fresh), [refresh]);
  return { ...state, reload, refresh };
}
