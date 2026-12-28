// One shared, polled fetch per loader: every component that reads the same endpoint shares one request and one timer.
import { useSyncExternalStore } from "react";
import { errText } from "./util";

const POLL_MS = 60_000;
/** A remount inside this window (a layout switch swaps the Home cards) reuses the data instead of fetching again. */
const FRESH_MS = 10_000;

export type Polled<T> = { data: T | null; error: string };
type Feed = { snap: Polled<unknown>; at: number; subs: Set<() => void>; inflight?: Promise<void>; subscribe: (cb: () => void) => () => void };

const feeds = new Map<() => Promise<unknown>, Feed>();

/** Joins the fetch in flight, or starts one. */
function fetchShared(f: Feed, load: () => Promise<unknown>): Promise<void> {
  f.inflight ??= load()
    .then(
      (data) => void (f.snap = { data, error: "" }),
      (e: unknown) => void (f.snap = { data: f.snap.data, error: errText(e) }),
    )
    .finally(() => {
      f.inflight = undefined;
      f.at = Date.now();
      for (const cb of f.subs) cb();
    });
  return f.inflight;
}

function feedOf(load: () => Promise<unknown>): Feed {
  let f = feeds.get(load);
  if (f) return f;
  let timer: number | undefined;
  const made: Feed = {
    snap: { data: null, error: "" },
    at: 0,
    subs: new Set(),
    subscribe: (cb) => {
      made.subs.add(cb);
      if (made.subs.size === 1) {
        if (Date.now() - made.at > FRESH_MS) void fetchShared(made, load);
        timer = window.setInterval(() => !document.hidden && void fetchShared(made, load), POLL_MS);
      }
      return () => {
        made.subs.delete(cb);
        if (made.subs.size === 0) clearInterval(timer);
      };
    },
  };
  f = made;
  feeds.set(load, f);
  return f;
}

/** Fetches again after a write. A fetch already in flight may predate the write, so it is waited out first. */
export async function refreshPolled(load: () => Promise<unknown>): Promise<void> {
  const f = feedOf(load);
  await f.inflight;
  await fetchShared(f, load);
}

/** Loads on mount and every minute while the page is visible. Keeps the last good data when a refresh fails. */
export function usePolled<T>(load: () => Promise<T>): Polled<T> {
  const f = feedOf(load);
  return useSyncExternalStore(f.subscribe, () => f.snap) as Polled<T>;
}
