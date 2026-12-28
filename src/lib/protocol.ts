// Shared contract between server/ and src/. Server and browser both import this file.
// omp frames are passed through untouched (`frame: RpcFrame`) so new omp versions never break the bridge.

export type RpcFrame = { type: string; [k: string]: unknown };

/** One live `omp --mode rpc-ui` child process. `key` is server-assigned and stable for the process lifetime. */
export type LiveInfo = {
  key: string;
  cwd: string;
  sessionFile?: string;
  sessionId?: string;
  title: string;
  status: "starting" | "idle" | "running" | "exited";
  /** Started with `--no-session`: nothing is saved; gone when the process ends. */
  ephemeral?: boolean;
};

/** A session open in a terminal `omp` (another process holds its lease). Read-only in Anvil. */
export type TerminalSession = { id: string; path: string; cwd: string; title: string; modified: number };

// Browser → server over WebSocket /ws
export type ClientMsg =
  | { t: "hello" } // after (re)connect: server replies with `live`
  // resume = absolute session .jsonl path. ephemeral = `--no-session` (never saved; cannot combine with resume).
  // folderId: new session goes into that folder; the folder's defaults fill any field not given here.
  // On resume, the session's own folder supplies approvalMode only (omp restores model and thinking).
  | { t: "open"; reqId: string; cwd: string; resume?: string; model?: string; thinking?: string; approvalMode?: ApprovalMode; ephemeral?: boolean; folderId?: string }
  | { t: "cmd"; key: string; reqId: string; cmd: RpcFrame } // any omp RpcCommand without `id`; server assigns the id
  | { t: "ui"; key: string; response: RpcFrame } // extension_ui_response body: { id, value } | { id, confirmed } | { id, cancelled } | { id, answers }
  | { t: "close"; key: string }
  // What this tab shows: the live chat key (if any) and whether the tab is visible. Push skips chats being watched.
  | { t: "presence"; key?: string; visible: boolean };

// Server → browser over WebSocket /ws
export type ServerMsg =
  | { t: "live"; sessions: LiveInfo[] } // full list, broadcast on any change
  | { t: "terminal"; sessions: TerminalSession[] } // sessions held by a terminal omp; full list, on change and on hello
  | { t: "opened"; reqId: string; key: string }
  | { t: "res"; key: string; reqId: string; ok: boolean; data?: unknown; error?: string }
  | { t: "frame"; key: string; frame: RpcFrame } // every non-response omp frame (events, prompt_result, extension_ui_request, ...), rpc_chunk already reassembled
  | { t: "exit"; key: string; code: number | null; stderr?: string }
  | { t: "error"; reqId?: string; error: string };

// REST DTOs
export type Info = { ompVersion: string; protocolVersion: number; home: string };
/** One rate-limit window of one account, from `omp usage --json`. `usedPct` 0..100; status from omp. */
export type UsageWindow = { id: string; label: string; usedPct: number; resetsAt: number | null; status: "ok" | "warning" | "exhausted" | string };
/** `windows` is empty when omp lists the account under `accountsWithoutUsage` (its usage fetch failed or is rate-limited). */
export type UsageAccount = { email: string; org: string; windows: UsageWindow[] };
/** Pooled capacity per window across accounts (omp `capacity`): `remaining` is in whole-account units. */
export type UsagePool = { window: string; accounts: number; remaining: number };
export type Usage = { provider: string; fetchedAt: number; accounts: UsageAccount[]; pool: UsagePool[] };
/** `omp login anthropic` run by the server: the sign-in URL, plus the this-machine shortcut when omp offers one. */
export type LoginStart = { id: string; url: string; local?: string };
export type LoginStatus = { state: "waiting" | "done" | "failed"; message: string };
/** omp `--approval-mode` values. */
export type ApprovalMode = "always-ask" | "always-ask-cached" | "write" | "yolo";
export type Project = { cwd: string; name: string; sessionCount: number; modified: number };
/** `parent`: header `parentSession` as written by omp: a session id (moved on lease conflict) or an absolute file path (Edit/Regenerate/Fork/Handoff).
 *  `active`: time of the last conversation message (renames and title rewrites do not change it; `modified` is file mtime). */
export type SessionSummary = { path: string; id: string; cwd: string; title: string; created: number; modified: number; active: number; size: number; parent?: string };
/** `/api/activity`: session counts per local day/hour plus per-account 5h load, for the Home charts. Local = the server's time zone. */
export type Activity = {
  generatedAt: number;
  /** Sessions created per local day, last 371 days, oldest first. */
  days: { date: string; count: number }[];
  /** Sessions with activity (created or last message) in each local hour of today. */
  today: number[];
  /** [Sun..Sat][hour 0..23]: sessions created in the last 90 days. */
  weekHour: number[][];
  /** `streak`: consecutive days with a session, counted back from today (from yesterday while today is still empty). `longest`: best run in `days`. */
  totals: { today: number; week: number; streak: number; longest: number };
  /** One per account seen in omp's usage history. `hours`: highest 5h used fraction (0..1; 1 when exhausted) in each of the last 24 local hours, oldest first, null without a snapshot. `weekLeft`: weekly % left. */
  accounts: { email: string; hours: (number | null)[]; weekLeft: number | null; status: string }[];
  /** Start (epoch ms) of the first bucket of `accounts[].hours`. */
  hoursFrom: number;
  /** Set when `omp usage --history` failed; `accounts` is then empty. */
  accountsError?: string;
};
/** Active branch only, `message` entries in order (`message` = omp AgentMessage: role user|assistant|toolResult|...). */
export type Transcript = { id: string; cwd: string; title: string; messages: unknown[] };
export type ModelInfo = { selector: string; provider: string; id: string; name: string; contextWindow: number; reasoning: boolean };
export type Roles = Record<string, string>;
/** Edge Beta tabs via the OMP browser relay (127.0.0.1:9224). `tabs`/`hibernated` null when the relay or its extension is down. `lastLog`: newest TabLogs/*.md. */
export type TabsState = { relay: boolean; extension: boolean; tabs: number | null; hibernated: number | null; lastLog: string | null };
/** Anvil-only to-do list (~/.omp/agent/anvil-web/todos.json), shared by desktop and phone. `created` is epoch ms. Every todo endpoint answers with the whole list in order. */
export type Todo = { id: string; text: string; done: boolean; created: number };

// Session library. Pins and titles are omp's own (session-pins.json, title slot), so `omp -r` shows the same.
// Folders are Anvil-only (~/.omp/agent/anvil-web/library.json), keyed by session id.
/** Applied when a session starts from this folder. model = role or "provider/id" selector; thinking = omp level. */
export type FolderDefaults = { model?: string; thinking?: string; approvalMode?: ApprovalMode };
export type Folder = { id: string; name: string; defaults?: FolderDefaults };
/** One row per conversation: `threadId` groups the files of one thread, `tip` marks its newest file (the only one lists show), `versions` counts the thread's files.
 *  folderId, tags, archived and pinned are the thread's effective values on every member.
 *  `archived`: the session itself is archived. It is also hidden when its folder or project is in `archivedScopes`.
 *  `tags`: Anvil-only labels, lowercase, deduped. Anvil-only, like folders; omp itself still lists the session. */
export type LibrarySession = SessionSummary & { pinned: boolean; folderId: string | null; archived: boolean; tags: string[]; threadId: string; tip: boolean; versions: number };
/** Every session `omp -r` "All projects" would list (empty untitled stubs dropped unless pinned), newest first. */
/** `order`: manual session order per scope ("pinned" or a folder id), set by dragging; apply with `arrange()`.
 *  `archivedScopes`: archived folder ids and "project:<cwd>" keys. */
export type Library = { sessions: LibrarySession[]; folders: Folder[]; order: Record<string, string[]>; archivedScopes: string[] };
/** Ranked best first. `snippet` is the matched text with surrounding context. */
export type SearchHit = { id: string; field: "title" | "message" | "cwd" | "id" | "tag"; snippet: string };
export type ExportFormat = "html" | "md" | "json";
