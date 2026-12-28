// One `omp --mode rpc-ui` child per live session, plus the registry of them.
import type { ApprovalMode, LiveInfo, RpcFrame } from "../src/lib/protocol";
import { ompPath } from "./cli";
import { addLink } from "./folders";
import { normPath, sessionTitle } from "./scan";

export const MAX_LIVE = 8;
const HANDSHAKE_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 60_000;
const UNTIMED: Record<string, true> = { prompt: true, compact: true, handoff: true };
const STDERR_TAIL = 4096;
/** Anthropic's prompt cache lives 1 h from the last request send. Compact at 50 min, while the cache is still warm, so the return turn does not rewrite a huge context. */
export const IDLE_COMPACT_MS = 50 * 60_000;
export const IDLE_COMPACT_MIN_TOKENS = 100_000;
const CHUNK_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

import { isRec, type Rec } from "../src/lib/util";

/** Protocol learned from the first child's handshake; served by /api/info. */
export let learnedProtocol = 2;

export type Response = { ok: boolean; data?: unknown; error?: string };

/** Reassembles protocol v2 `rpc_chunk` frames (see omp src/modes/rpc/rpc-frame.ts). */
class ChunkDecoder {
  private pending?: { chunkId: string; count: number; byteLength: number; next: number; parts: Buffer[] };

  push(v: Rec): Rec | undefined {
    if (v.type !== "rpc_chunk") {
      if (this.pending) this.pending = undefined;
      return v;
    }
    const { chunkId, index, count, byteLength, data } = v;
    if (typeof chunkId !== "string" || typeof index !== "number" || typeof count !== "number" || typeof byteLength !== "number" || typeof data !== "string" || !CHUNK_RE.test(data)) {
      throw new Error("invalid rpc chunk");
    }
    if (!this.pending) {
      if (index !== 0) throw new Error("rpc chunk sequence must start at 0");
      this.pending = { chunkId, count, byteLength, next: 0, parts: [] };
    }
    const p = this.pending;
    if (p.chunkId !== chunkId || p.count !== count || p.next !== index) {
      this.pending = undefined;
      throw new Error("rpc chunk sequence mismatch");
    }
    p.parts.push(Buffer.from(data, "base64"));
    p.next++;
    if (p.next < p.count) return undefined;
    this.pending = undefined;
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(p.parts)));
    if (!isRec(parsed)) throw new Error("rpc frame must be an object");
    return parsed;
  }
}

/** CLI flags for one child. `ephemeral` = `--no-session`. */
export type SpawnOpts = { model?: string; thinking?: string; approvalMode?: ApprovalMode; ephemeral?: boolean; extraArgs?: string[] };

export type ChildEvents = {
  onFrame(key: string, frame: RpcFrame): void;
  onChange(): void;
  onExit(key: string, code: number | null, stderr: string): void;
};

let seq = 0;

export class Child {
  readonly key = `s${++seq}-${Date.now().toString(36)}`;
  title: string;
  status: LiveInfo["status"] = "starting";
  readonly ephemeral: boolean;
  sessionFile?: string;
  sessionId?: string;
  /** Set while a command or omp notice is moving this process to a new file of the same conversation: the id change is lineage. */
  private linkNext = false;
  stderrTail = "";
  private proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
  private pending = new Map<string, (r: Response) => void>();
  private reqSeq = 0;
  private titleLocked = false;
  private ready!: (f: Rec) => void;
  private readyP = new Promise<Rec>((res) => (this.ready = res));
  private closing = false;
  /** Idle delay before a cache-saving compaction; a field so tests can shorten it. */
  idleCompactMs = IDLE_COMPACT_MS;
  private idleTimer?: NodeJS.Timeout;

  constructor(
    readonly cwd: string,
    readonly resume: string | undefined,
    opts: SpawnOpts,
    private ev: ChildEvents,
  ) {
    this.title = "New session";
    const { model, thinking, approvalMode } = opts;
    this.ephemeral = opts.ephemeral === true;
    this.proc = Bun.spawn(
      [
        ompPath(), "--mode", "rpc-ui", "--cwd", cwd,
        ...(resume ? ["--resume", resume] : []),
        ...(model ? ["--model", model] : []),
        ...(thinking ? ["--thinking", thinking] : []),
        ...(approvalMode ? ["--approval-mode", approvalMode] : []),
        ...(this.ephemeral ? ["--no-session"] : []),
        ...(opts.extraArgs ?? []),
      ],
      {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        // Terminal-only extension chatter that arrives as a notice on every start/resume: pi-image-tools tries Sixel
        // (terminal image previews, meaningless in a browser) and warns when the PowerShell module is missing; ponytail
        // announces itself. Both extensions keep working; only the startup toasts go.
        env: { ...process.env, PI_IMAGE_TOOLS_DISABLE_SIXEL: "1", PONYTAIL_QUIET_STARTUP: "1" },
      },
    );
    void this.readStdout();
    void this.readStderr();
    void this.proc.exited.then((code) => this.onExit(code));
    if (resume) void sessionTitle(resume).then((t) => t && !this.titleLocked && ((this.title = t), (this.titleLocked = true), this.ev.onChange()));
  }

  get pid(): number {
    return this.proc.pid;
  }

  info(): LiveInfo {
    return { key: this.key, cwd: this.cwd, sessionFile: this.sessionFile, sessionId: this.sessionId, title: this.title, status: this.status, ...(this.ephemeral && { ephemeral: true }) };
  }

  /** Spawn → ready → negotiate → config → get_state. Rejects with the stderr tail on failure. */
  async start(): Promise<void> {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("handshake timed out")), HANDSHAKE_TIMEOUT_MS));
    const dead = this.proc.exited.then(() => {
      throw new Error("omp exited during startup");
    });
    try {
      await Promise.race([this.handshake(), timeout, dead]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      void this.close();
      throw new Error(this.stderrTail.trim() ? `${msg}\n${this.stderrTail.trim()}` : msg);
    }
    if (this.status === "starting") this.setStatus("idle");
  }

  private async handshake(): Promise<void> {
    const ready = await this.readyP;
    const supported = Array.isArray(ready.supportedProtocolVersions) ? ready.supportedProtocolVersions : [];
    if (supported.includes(2)) {
      const r = await this.request({ type: "negotiate_protocol", protocolVersion: 2 });
      if (!r.ok) throw new Error(`negotiate_protocol: ${r.error}`);
      learnedProtocol = 2;
    } else if (typeof ready.protocolVersion === "number") learnedProtocol = ready.protocolVersion;
    for (const cmd of [
      { type: "set_ask_dialog", enabled: true },
      { type: "set_event_filter", events: null, messageUpdates: "delta" },
    ]) {
      const r = await this.request(cmd);
      if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    }
    await this.refreshState(true);
  }

  async refreshState(strict = false): Promise<void> {
    const r = await this.request({ type: "get_state" });
    if (!r.ok || !isRec(r.data)) {
      if (strict) throw new Error(`get_state: ${r.error ?? "bad response"}`);
      return;
    }
    const d = r.data;
    if (typeof d.sessionFile === "string") this.sessionFile = d.sessionFile;
    if (typeof d.sessionId === "string") this.moveTo(d.sessionId);
    if (typeof d.sessionName === "string" && d.sessionName) {
      this.title = d.sessionName;
      this.titleLocked = true;
    }
    this.ev.onChange();
  }

  /** Adopt a session id; when the process moved to another file of the same conversation, record old → new so lineage survives deleted files. */
  private moveTo(id: string): void {
    if (this.sessionId && id !== this.sessionId && this.linkNext && !this.ephemeral) addLink(id, this.sessionId).catch(() => {});
    this.sessionId = id;
  }

  /** Send a command with a server-assigned id; resolves with the matching response. */
  request(cmd: RpcFrame): Promise<Response> {
    const id = `r${++this.reqSeq}`;
    return new Promise((resolve) => {
      // Long-running commands stay untimed; everything else gets a deadline so a hung omp cannot park the caller forever.
      const timer = UNTIMED[cmd.type] ? undefined : setTimeout(() => (this.pending.delete(id), resolve({ ok: false, error: "request timed out" })), REQUEST_TIMEOUT_MS);
      this.pending.set(id, (r) => (clearTimeout(timer), resolve(r)));
      if (!this.write({ ...cmd, id })) {
        this.pending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false, error: "process not running" });
      }
    });
  }

  /** Browser command: tracks title from the first prompt and refreshes state after session-switching commands. */
  async command(cmd: RpcFrame): Promise<Response> {
    if (cmd.type === "prompt" && !this.titleLocked && typeof cmd.message === "string") {
      const t = cmd.message.replace(/\s+/g, " ").trim().slice(0, 60);
      if (t) {
        this.title = t;
        this.titleLocked = true;
        this.ev.onChange();
      }
    }
    const lineage = ["fork", "branch", "handoff"].includes(cmd.type);
    if (lineage) this.linkNext = true;
    const r = await this.request(cmd);
    if (!r.ok) this.linkNext = false;
    if (r.ok && ["new_session", "switch_session", "fork", "branch", "handoff", "open_session", "set_session_name"].includes(cmd.type)) {
      // Except a rename, the command moved this process to another file: its title is that file's, not the old chat's.
      // Reset before the browser sees the response so a follow-up prompt can claim the title.
      if (cmd.type !== "set_session_name") {
        this.titleLocked = false;
        this.title = "New session";
        this.ev.onChange();
      }
      void this.refreshState()
        .finally(() => (this.linkNext = false))
        .then(() => this.sessionFile && sessionTitle(this.sessionFile))
        .then((t) => t && t !== "Untitled" && !this.titleLocked && ((this.title = t), (this.titleLocked = true), this.ev.onChange()));
    }
    return r;
  }

  /** extension_ui_response: no id, no response frame. */
  sendUi(response: RpcFrame): void {
    this.write({ ...response, type: "extension_ui_response" });
  }

  private write(obj: Rec): boolean {
    if (this.status === "exited") return false;
    try {
      this.proc.stdin.write(`${JSON.stringify(obj)}\n`);
      void this.proc.stdin.flush();
      return true;
    } catch {
      return false;
    }
  }

  private setStatus(s: LiveInfo["status"]): void {
    if (this.status === s || this.status === "exited") return;
    const after = this.status;
    this.status = s;
    // Only a finished turn leaves a warm cache; a chat that was just opened would pay a cold read for nothing.
    // Compaction emits no agent_start, so its own settle frames hit the early return above and never re-arm.
    this.stopIdleCompact();
    if (s === "idle" && after === "running" && !this.ephemeral) this.idleTimer = setTimeout(() => void this.idleCompact(), this.idleCompactMs);
    this.ev.onChange();
  }

  private stopIdleCompact(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }

  private async idleCompact(): Promise<void> {
    this.idleTimer = undefined;
    if (this.status !== "idle") return;
    const st = await this.request({ type: "get_state" });
    if (!st.ok || !isRec(st.data) || this.status !== "idle") return;
    const d = st.data;
    const tokens = isRec(d.contextUsage) && typeof d.contextUsage.tokens === "number" ? d.contextUsage.tokens : 0;
    if (d.isStreaming !== false || d.isCompacting !== false || d.isSettled === false || tokens < IDLE_COMPACT_MIN_TOKENS) return;
    const r = await this.request({ type: "compact" });
    if (!r.ok) console.warn(`idle compact ${this.key}: ${r.error ?? "failed"}`);
  }

  private handle(frame: Rec): void {
    const type = frame.type;
    if (type === "ready") return this.ready(frame);
    if (type === "response") {
      const id = typeof frame.id === "string" ? frame.id : undefined;
      const done = id ? this.pending.get(id) : undefined;
      if (id && done) {
        this.pending.delete(id);
        done({ ok: frame.success === true, data: frame.data, error: typeof frame.error === "string" ? frame.error : undefined });
      }
      return;
    }
    if (this.status !== "starting") {
      if (type === "agent_start") this.setStatus("running");
      else if (type === "prompt_result" || type === "session_settled" || (type === "agent_end" && (frame.yielded === true || frame.isTerminal === true))) this.setStatus("idle");
    }
    if (type === "notice" && frame.source === "session-persistence") {
      // omp moved this session to a new file (lease conflict): the cached path and id are stale
      this.linkNext = true;
      void this.refreshState().finally(() => (this.linkNext = false));
    }
    if (type === "session_info_update") {
      if (typeof frame.sessionId === "string") this.moveTo(frame.sessionId);
      if (typeof frame.title === "string" && frame.title) {
        this.title = frame.title;
        this.titleLocked = true;
      }
      this.ev.onChange();
    }
    this.ev.onFrame(this.key, frame as RpcFrame);
  }

  private async readStdout(): Promise<void> {
    const decoder = new TextDecoder();
    const chunks = new ChunkDecoder();
    let buf = "";
    const line = (l: string) => {
      if (!l.trim()) return;
      try {
        const v: unknown = JSON.parse(l);
        const frame = isRec(v) ? chunks.push(v) : undefined;
        if (frame) this.handle(frame);
      } catch {
        // bad line or chunk: drop, keep the stream alive
      }
    };
    for await (const part of this.proc.stdout) {
      buf += decoder.decode(part, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    }
    line(buf);
  }

  private async readStderr(): Promise<void> {
    const decoder = new TextDecoder();
    for await (const part of this.proc.stderr) this.stderrTail = (this.stderrTail + decoder.decode(part, { stream: true })).slice(-STDERR_TAIL);
  }

  private onExit(code: number | null): void {
    this.status = "exited";
    this.stopIdleCompact();
    for (const done of this.pending.values()) done({ ok: false, error: "process exited" });
    this.pending.clear();
    // let readStderr drain a tick so the tail is complete
    setTimeout(() => this.ev.onExit(this.key, code, this.stderrTail), 50);
  }

  /** End stdin (graceful drain), then force-kill the process tree after 5 s. */
  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    this.stopIdleCompact();
    try {
      void this.proc.stdin.end();
    } catch {
      // already closed
    }
    const timer = setTimeout(() => this.kill(), 5000);
    await this.proc.exited;
    clearTimeout(timer);
  }

  kill(): void {
    if (this.status === "exited") return;
    this.stopIdleCompact();
    // taskkill /T takes the whole tree; if it fails (exit != 0), kill just the child
    if (process.platform !== "win32" || Bun.spawnSync(["taskkill", "/PID", String(this.proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" }).exitCode !== 0) this.proc.kill();
  }
}

/** Registry of live children. */
export class Hub {
  private children = new Map<string, Child>();

  constructor(
    private notify: {
      live(sessions: LiveInfo[]): void;
      frame(key: string, frame: RpcFrame): void;
      exit(key: string, code: number | null, stderr: string): void;
    },
  ) {}

  list(): LiveInfo[] {
    return [...this.children.values()].map((c) => c.info());
  }

  /** Every session file/id an Anvil child owns, including the `resume` path it was spawned with. */
  owned(): { ids: string[]; paths: string[] } {
    const cs = [...this.children.values()];
    return { ids: cs.flatMap((c) => (c.sessionId ? [c.sessionId] : [])), paths: cs.flatMap((c) => [c.sessionFile, c.resume].filter((p): p is string => !!p)) };
  }

  get(key: string): Child | undefined {
    return this.children.get(key);
  }

  /** Registers a `starting` child immediately; await `.start()` on it. Throws on guard violations. `resumeId`: the id of the `resume` file, when known. */
  spawn(cwd: string, resume?: string, opts: SpawnOpts = {}, resumeId?: string): Child {
    if (this.children.size >= MAX_LIVE) throw new Error(`too many live sessions (max ${MAX_LIVE})`);
    if (resume) {
      const want = normPath(resume);
      // Compare the current file and id of every child, not only what it was spawned with: omp can move a live session to a new file.
      for (const c of this.children.values()) {
        if ([c.resume, c.sessionFile].some((p) => p && normPath(p) === want) || (resumeId && c.sessionId === resumeId)) throw new Error("session is already open in another live process");
      }
    }
    const child = new Child(cwd, resume, opts, {
      onFrame: (k, f) => this.notify.frame(k, f),
      onChange: () => this.notify.live(this.list()),
      onExit: (k, code, stderr) => {
        this.children.delete(k);
        this.notify.exit(k, code, stderr);
        this.notify.live(this.list());
      },
    });
    this.children.set(child.key, child);
    this.notify.live(this.list());
    return child;
  }

  /** Synchronous hard stop for process exit. */
  killAll(): void {
    for (const c of this.children.values()) c.kill();
  }
}
