import type { CodingStatus, PinRequest } from "../coding/types";
import type { Activity, ExportFormat, Folder, FolderDefaults, Info, Library, ModelInfo, Project, Roles, SearchHit, SessionSummary, TabsState, Transcript, Usage } from "./protocol";
import type { McpStatus } from "../mcp/types";
import type { SkillsState } from "../skills/types";
import type { Todo } from "./protocol";
import type { LoginStart, LoginStatus } from "./protocol";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.text()) || `${path}: ${res.status}`);
  return res.json() as Promise<T>;
}
const get = <T>(path: string) => call<T>("GET", path);

const q = encodeURIComponent;

export const api = {
  info: () => get<Info>("/api/info"),
  projects: () => get<Project[]>("/api/projects"),
  /** All sessions when `cwd` is omitted. Newest first. */
  sessions: (cwd?: string) => get<SessionSummary[]>(cwd ? `/api/sessions?cwd=${q(cwd)}` : "/api/sessions"),
  transcript: (path: string) => get<Transcript>(`/api/transcript?path=${q(path)}`),
  models: () => get<ModelInfo[]>("/api/models"),
  roles: () => get<Roles>("/api/roles"),
  setRole: (role: string, selector: string) => call<Roles>("PUT", "/api/roles", { role, selector }),
  /** Project-relative file paths for `@` mentions, capped server-side. */
  files: (cwd: string) => get<string[]>(`/api/files?cwd=${q(cwd)}`),
  /** Anthropic account rate limits from `omp usage --json` (omp and the server both cache; ~30 s fresh). */
  usage: () => get<Usage>("/api/usage"),
  login: {
    start: () => call<LoginStart>("POST", "/api/accounts/login", { provider: "anthropic" }),
    status: (id: string) => get<LoginStatus>(`/api/accounts/login/${id}`),
    code: (id: string, input: string) => call<{ ok: true }>("POST", `/api/accounts/login/${id}/code`, { input }),
    cancel: (id: string) => call<{ ok: true }>("DELETE", `/api/accounts/login/${id}`),
  },
  coding: () => get<CodingStatus>("/api/coding"),
  /** Moves or creates a coding block on the calendar and pins it; the planner then plans around it. Resolves to every pinned event id. */
  pinBlock: (b: PinRequest) => call<{ ok: true; eventId: string; pinned: string[] }>("POST", "/api/coding/pin", b),
  unpinBlock: (eventId: string) => call<{ ok: true; pinned: string[] }>("POST", "/api/coding/unpin", { eventId }),
  /** Sessions per day and hour plus 5 h account load (server caches 2 min). */
  activity: () => get<Activity>("/api/activity"),

  library: () => get<Library>("/api/library"),
  /** Full-text search over title, messages, cwd, id and tags. */
  search: (text: string) => get<SearchHit[]>(`/api/search?q=${q(text)}`),
  /** Writes omp's own title (same as `/rename`). 409 when another omp process has the session open. */
  rename: (id: string, title: string) => call<Library>("PUT", `/api/sessions/${q(id)}/title`, { title }),
  /** Writes omp's session-pins.json (same as `/pin`). */
  pin: (id: string, pinned: boolean) => call<Library>("PUT", `/api/sessions/${q(id)}/pin`, { pinned }),
  moveToFolder: (id: string, folderId: string | null) => call<Library>("PUT", `/api/sessions/${q(id)}/folder`, { folderId }),
  /** Anvil-only: hides the session everywhere except the Archive view. */
  archive: (id: string, archived: boolean) => call<Library>("PUT", `/api/sessions/${q(id)}/archive`, { archived }),
  /** Anvil-only labels. Server trims, lowercases, dedupes; 1..32 chars each, max 20. */
  setTags: (id: string, tags: string[]) => call<Library>("PUT", `/api/sessions/${q(id)}/tags`, { tags }),
  /** Deletes the session file and its artifacts for good (omp's own delete). 409 when an omp process has it open. */
  deleteSession: (id: string) => call<Library>("DELETE", `/api/sessions/${q(id)}`),
  /** GET URL that downloads the session (Content-Disposition attachment). html = omp's own `--export`. */
  exportUrl: (id: string, format: ExportFormat) => `/api/sessions/${q(id)}/export?format=${format}`,
  /** Archives a whole folder (its id) or project ("project:<cwd>"): it and its sessions hide outside Archive. */
  archiveScope: (scope: string, archived: boolean) => call<Library>("PUT", "/api/scopes/archive", { scope, archived }),
  /** Saves the manual session order of `scope` ("pinned" or a folder id). */
  reorder: (scope: string, ids: string[]) => call<Library>("PUT", "/api/order", { scope, ids }),
  createFolder: (name: string) => call<Folder>("POST", "/api/folders", { name }),
  renameFolder: (id: string, name: string) => call<Library>("PUT", `/api/folders/${q(id)}`, { name }),
  /** Sessions in it move back to "no folder". */
  deleteFolder: (id: string) => call<Library>("DELETE", `/api/folders/${q(id)}`),
  /** Replaces the folder's defaults; `{}` clears them. */
  setFolderDefaults: (id: string, defaults: FolderDefaults) => call<Library>("PUT", `/api/folders/${q(id)}/defaults`, { defaults }),
  /** Local speech-to-text (same engine as the meeting recorder). Body: one recorded clip (webm/ogg/wav). 503 while the model loads. */
  transcribe: async (audio: Blob): Promise<{ text: string }> => {
    const res = await fetch("/api/transcribe", { method: "POST", headers: { "content-type": audio.type || "application/octet-stream" }, body: audio });
    if (!res.ok) throw new Error((await res.text()) || `transcribe: ${res.status}`);
    return res.json() as Promise<{ text: string }>;
  },
  /** Read aloud with local Kokoro. Resolves to WAV audio; the first call downloads and loads the model. */
  tts: async (text: string, voice: string, speed: number, signal?: AbortSignal): Promise<Blob> => {
    const res = await fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, voice, speed }), signal });
    if (!res.ok) throw new Error((await res.text()) || `tts: ${res.status}`);
    return res.blob();
  },
  /** Close the terminal omp holding this session (409 with the reason when it is busy or the holder is unclear). */
  takeOver: (path: string) => call<{ ok: true }>("POST", "/api/terminal/takeover", { path }),
  getTabs: () => get<TabsState>("/api/tabs"),
  mcp: () => get<McpStatus>("/api/mcp"),
  openTabLog: () => call<{ ok: boolean }>("POST", "/api/tabs/open-log"),
  skills: () => get<SkillsState>("/api/skills"),
  /** SKILL.md without its frontmatter, as plain text. */
  skillDoc: async (name: string): Promise<string> => {
    const res = await fetch(`/api/skills/${q(name)}/doc`);
    if (!res.ok) throw new Error((await res.text()) || `skill doc: ${res.status}`);
    return res.text();
  },
  /** Off adds the name to omp's skills.ignoredSkills. Every skills call resolves to the whole refreshed list. */
  setSkillEnabled: (name: string, enabled: boolean) => call<SkillsState>("PUT", `/api/skills/${q(name)}`, { enabled }),
  setSkillMode: (name: string, mode: "auto" | "manual") => call<SkillsState>("PUT", `/api/skills/${q(name)}/mode`, { mode }),
  setSkillGroup: (name: string, group: string | null) => call<SkillsState>("PUT", `/api/skills/${q(name)}/group`, { group }),
  /** To-do list. Every method resolves to the whole list in order. */
  todos: () => get<Todo[]>("/api/todos"),
  addTodo: (text: string) => call<Todo[]>("POST", "/api/todos", { text }),
  patchTodo: (id: string, patch: { text?: string; done?: boolean }) => call<Todo[]>("PATCH", `/api/todos/${q(id)}`, patch),
  deleteTodo: (id: string) => call<Todo[]>("DELETE", `/api/todos/${q(id)}`),
  reorderTodos: (ids: string[]) => call<Todo[]>("PUT", "/api/todos/order", { ids }),
  clearDoneTodos: () => call<Todo[]>("POST", "/api/todos/clear-done"),
};
