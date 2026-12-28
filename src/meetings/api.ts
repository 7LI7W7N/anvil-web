import type { MeetingDetail, MeetingSettings, MeetingState, Meta } from "./types";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error((await res.text()) || `${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const meetingsApi = {
  list: () => call<Meta[]>("/api/meetings"),
  get: (id: string) => call<MeetingDetail>(`/api/meetings/${encodeURIComponent(id)}`),
  start: (o: { title?: string; app?: string } = {}) => call<Meta>("/api/meetings/start", json("POST", o)),
  stop: () => call<Meta>("/api/meetings/stop", { method: "POST" }),
  remove: (id: string) => call<Meta[]>(`/api/meetings/${encodeURIComponent(id)}`, { method: "DELETE" }),
  settings: (patch: Partial<MeetingSettings>) => call<MeetingState>("/api/meetings/settings", json("PUT", patch)),
};
