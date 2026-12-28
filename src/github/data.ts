import { useCallback, useEffect, useState } from "react";

export interface Profile {
  login: string; name: string | null; avatarUrl: string; bio: string | null; url: string;
  followers: number; following: number; publicRepos: number; privateRepos: number; created: string;
}
export interface Day { date: string; count: number; color: string; level: number }
export interface Contributions { year: number | null; years: number[]; total: number; weeks: Day[][] }
export interface Lang { name: string; bytes: number; color: string | null; percent: number }
export interface Languages { totalBytes: number; repoCount: number; languages: Lang[] }
export interface Repo {
  name: string; fullName: string; private: boolean; fork: boolean; description: string | null;
  primaryLanguage: { name: string; color: string | null } | null; stars: number; pushedAt: string | null; url: string;
}

async function get<T>(path: string, refresh: boolean): Promise<T> {
  const r = await fetch(`/api/github/${path}${refresh ? (path.includes("?") ? "&" : "?") + "refresh=1" : ""}`);
  if (!r.ok) throw new Error((await r.text()) || `HTTP ${r.status}`);
  return (await r.json()) as T;
}

export interface Loaded<T> { data: T | null; error: string; loading: boolean; reload: () => void }

/** Fetches `path`; `reload()` re-fetches bypassing the server cache. */
export function useGh<T>(path: string): Loaded<T> {
  const [state, set] = useState<{ data: T | null; error: string; loading: boolean; path: string }>({ data: null, error: "", loading: true, path });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true, error: "", path }));
    get<T>(path, n > 0)
      .then((data) => live && set({ data, error: "", loading: false, path }))
      .catch((e: unknown) => live && set((s) => ({ ...s, error: e instanceof Error ? e.message : String(e), loading: false })));
    return () => {
      live = false;
    };
  }, [path, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data: state.path === path ? state.data : null, error: state.error, loading: state.loading, reload };
}

export function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  for (const [n, u] of [[31536000, "y"], [2592000, "mo"], [604800, "w"], [86400, "d"], [3600, "h"], [60, "m"]] as const) {
    if (s >= n) return `${Math.floor(s / n)}${u} ago`;
  }
  return "just now";
}
