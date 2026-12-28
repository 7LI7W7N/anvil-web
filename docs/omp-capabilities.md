# Open WebUI Feature Compatibility for omp-anvil

Evidence key: **[omp://doc]** = harness doc; **[anvil://doc]** = anvil integration doc; **[observed]** = RPC grep in anvil codebase; **[INFERENCE]** = derived from docs without direct observation.

## Summary

omp supports most Open WebUI features via RPC protocol v1/v2. Anvil-web currently uses ~13 core commands. Viable additions: session branching/forking (S), compaction/handoff (M), goals/btw side questions (M), subagent panel (M), marketplace/MCP management (M), memory views (M), approval-mode dashboard (S), voice/image roles (S). Collab attachment is explicitly deferred per plan (later).

---

## Capability Matrix

| Capability | omp Support | Command/Doc | Anvil Uses Now | Effort | Notes |
|---|---|---|---|---|---|
| **Fork / branch from earlier message** | Yes | `fork {entryId?}`, `branch {entryId}` [omp://rpc.md § Session] | No | S | RPC `fork` creates new session file with `parentSession`; `branch` moves leaf to user message for re-edit. Both documented; requires `get_tree` for entry discovery. |
| **Session tree / branch navigation view** | Yes | `get_tree` → `{tree, leafId}` [omp://rpc.md § State] | No | M | Returns nested `{entry, children}` structure. Not persisted to disk (recompute from entries); build UI tree, highlight leaf, navigate via `fork {entryId}` or `branch {entryId}`. |
| **Export HTML** | Yes | `export_html {outputPath?}` [omp://rpc.md § Session] | No | S | RPC command; returns `{path}` or omit for temp file. Embeds session + subagents + current system prompt + tool descriptions. No redaction (unlike `/share`). |
| **Export markdown** | [INFERENCE] | No explicit RPC; `/dump` slash command reads live context, not file | No | M | RPC `get_messages` / `get_messages_page` + manual `md` formatting. Use `dump` format (transcript + LLM request JSON sidecar). |
| **Share link (my.omp.sh)** | Yes | `/share` slash command only; RPC `export_html` + manual gzip+AES256-GCM [omp://session-operations-export-share-fork-resume.md § Share] | No | L | E2E encrypted snapshot → server/gist. Custom handler fallback. RPC: build snapshot, encrypt, `POST /s`. Non-trivial. |
| **Import from Claude/Codex** | Yes | `/resume @claude` / `/resume @codex` [omp://session-operations-export-share-fork-resume.md § Resume] | No | M | Interactive picker → converts & persists. RPC: no import RPC cmd; requires disk read of export format. Custom importer needed. |
| **Compaction (manual)** | Yes | `compact {customInstructions?}` [omp://rpc.md § Compaction] | No | S | Blocks while streaming. Fails `code:"session_busy"` during agent run. RPC ready. |
| **Compaction (auto toggle)** | Yes | `set_auto_compaction {enabled}` [omp://rpc.md § Compaction] | No | S | RPC toggle. Watch `auto_compaction_start` / `auto_compaction_end` events. |
| **Handoff** | Yes | `handoff {customInstructions?}` [omp://rpc.md § Session] | No | S | Blocks while streaming. Returns `{ savedPath? }` or null. Works in-memory. RPC ready. |
| **Steering (steer/follow_up)** | Yes | `steer`, `follow_up`, `prompt` with `streamingBehavior` [omp://rpc.md § Prompting] | [observed] | Done | Anvil uses `prompt {streamingBehavior: "followUp"}`. `steer` interrupts at next boundary. Queue chips read from `get_state.queuedMessages`. |
| **Queue editing (remove/promote)** | Yes | `remove_queued_message {queue, message}`, `promote_queued_message {message}` [omp://rpc.md § Prompting] | No | S | Remove returns `{removed, images?, imagesDropped?}`. Promote returns `{promoted}`. Both match on text. RPC ready. |
| **Subagent panel** | Yes | `set_subagent_subscription {level}`, `get_subagents`, `get_subagent_messages {subagentId?, sessionFile?}` [omp://rpc.md § State] | No | M | Event types: `subagent_lifecycle`, `subagent_progress`, `subagent_event`. Gated: off→progress→events. No kill/revive over RPC (collab-only for now). |
| **Goals (create/pause/resume/drop)** | Yes | `goal {op, objective?, token_budget?}` [omp://rpc.md § State] | No | M | Returns `{goal, state}`. Continuation auto-runs if `goal.continuationModes` includes `"rpc"` (check `get_state.goal`). Events: `goal_updated`. |
| **BTW (side questions)** | Yes | `btw {question, recordId?}`, `get_btw_history` [omp://rpc.md § State] | No | S | Returns `{record}`. Events: `btw_delta`, `btw_record`. Stored alongside artifacts (not main transcript). RPC ready. |
| **Memory (observational/hindsight)** | Yes | `memory://root` / `memory://<id>` URLs; `/memory` slash command [omp://memory.md] | No | M | Three backends: `local` (project summaries), `hindsight` (remote bank), `mnemopi` (local SQLite). RPC: read via `memory://` URLs only; CLI `omp config get memory.backend`. Injection automatic at session start. |
| **Skills (list/enable/disable)** | Yes | `/plugins enable/disable` (marketplace) or `manage_skill` tool; `get_available_commands` [omp://rpc.md, skills.md] | [observed] | M | RPC `get_available_commands` lists them (~134 here). Enable/disable: CLI `omp plugin enable/disable --scope user\|project` or `/plugins`. Not RPC-native. |
| **Rules / plugins / marketplace** | Yes | `/marketplace install/uninstall/upgrade`, `/marketplace discover` [omp://marketplace.md] | No | L | Market plugins install under `~/.omp/plugins/`. RPC: no management commands; use CLI `omp plugin marketplace add/remove/install/uninstall` or TUI `/marketplace`. Catalog at `marketplaces.json` on disk. |
| **MCP servers (list/enable/disable)** | Yes | `/mcp add/remove/list/enable/disable/reload`, MCP config at `~/.omp/agent/mcp.json` or `.omp/mcp.json` [omp://mcp-config.md] | No | M | RPC: no management commands; read/write JSON config files directly or use CLI. Events: MCP tools appear in `get_available_commands`. Enable/disable: write `disabledServers` / `enabledServers` in `mcp.json` or CLI. |
| **Login / provider auth** | Yes | `get_login_providers`, `login {providerId}`, `logout {providerId, credentialId}`, `get_logout_accounts` [omp://rpc.md § Login] | No | S | RPC ready. TUI prompts ordinary input; secret inputs rejected over RPC (TUI-only). `login` waits for authz URL, then prompts normal input. |
| **Model catalog browsing** | Yes | `get_available_models` (waits for discovery, 1.77 MB chunked [observed]), `omp models --json` (CLI, 684 models/247 KB) [omp://rpc.md, models.md] | [observed] | S | RPC: huge response (v2 chunking required). CLI faster for UI: `omp models --json`, refresh with `omp models refresh`. Thinking levels: `get_available_thinking_levels`. |
| **Fast / slow mode** | Yes | `set_fast_mode {enabled}`, `set_slow_mode {enabled}` [omp://rpc.md § State] | No | S | RPC ready. `get_state` reports `fastModeEnabled/Active`, `slowModeSupported/Enabled`, `slowModeScope`. Per-model support varies. |
| **Cache warming** | Yes | `set_cache_warming {mode: "off"|"streaming"|"idle"}` [omp://rpc.md § Cache warming] | No | S | RPC ready. Returns `{mode}`. Event: none; re-read `get_state`. |
| **Usage limits & cost dashboard** | Yes | `get_session_stats` → `{cost, tokens, contextUsage}` [omp://rpc.md § Session] [observed] | [observed] | S | Anvil reads stats on open. Events: `advisor_cost_changed`. CLI `omp stats` for cross-session. Session `usage` on each message. |
| **Voice (dictation / TTS / live)** | Yes | `live_start/live_stop/live_mute` RPC events; `speech` / `dictation` model roles [omp://environment-variables.md, models.md] | No | M | RPC: voice events streamed but no UI integration (TUI-only). Model roles: `speech` (TTS), `dictation` (STT). Environment: `OPENAI_API_KEY` + `ELEVEN_LABS_API_KEY` or provider-native. |
| **Image generation role** | Yes | `image` model role [omp://models.md] | No | S | Select via `set_model {provider, modelId}`. Model kind `image` (distinct from `vision` chat). Runs `generate_image` tool internally. |
| **Approval mode per session** | Yes | `--approval-mode <mode>` CLI flag at spawn [omp://approval-mode.md] | No | S | Modes: `yolo`, `write`, `always-ask-cached`, `always-ask`. RPC: pass via spawn `--approval-mode`; no live toggle RPC. Cached grants: `~/.omp/approval-cache.db`. Events: prompts → `extension_ui_request {method:"select"|"confirm"|…}`. |
| **Attach to running TUI (collab)** | Yes | `omp collab list --json`, `omp collab link <instanceId>` [omp://collab.md] | No | L | Deferred. CLI only for now; no RPC spawn/control. Would require collab relay + WebSocket bridge. |
| **Bash `!` direct command** | Yes | `bash {command}`, `abort_bash` [omp://rpc.md § Bash] | No | S | RPC ready. Concurrent; responses match on `id`. Events: `tool_execution_*`. |
| **Python execution `$`** | [INFERENCE] | Treated like bash; no explicit RPC command (tools run through agent loop) | No | S | Runs via `eval` tool, not direct RPC. Events: `tool_execution_*`. |
| **Prompt history (history.db)** | [INFERENCE] | CLI `omp sessions --json` / `omp agents`; history at `~/.omp/agent/history.db` | No | M | RPC: none. Use `get_messages_page` (current session) or disk read for past. SDK `SessionManager.list()` indexes `history.db`. |
| **Prompt templates / custom `/` commands** | Yes | Built-in slash commands discovered via `get_available_commands` [omp://rpc.md] | [observed] | S | RPC: read only. List 134+ commands. User-custom commands: extension/skill registration (no RPC upload). Subcommands included. |
| **Notifications on agent finish** | [INFERENCE] | `prompt_result`, `session_settled`, `agent_end` events [omp://rpc.md § Event Stream] | No | S | RPC: stream these events. Browser: use Notification API on `prompt_result.status` or `session_settled`. No RPC push; host owns async notifications. |
| **Diff viewer for edit/write results** | [INFERENCE] | Tool results include `isError` and content (no structured diff); `/dump` includes diffs not in-context | No | M | Tool results are unstructured. `edit` / `ast-edit` return unified diffs in result text. RPC: forward as text; render with diff library (e.g., `diff-match-patch`). |

---

## Already Implemented in Anvil (Live)

- **Prompting**: `prompt`, `steer`, `follow_up`, abort via `sendCmd` [src/chat/views.tsx:144-149]
- **Model/thinking**: `set_model`, `set_thinking_level` [src/chat/views.tsx:144-145]
- **State refresh**: `get_state`, `get_session_stats`, `get_messages_page` [src/lib/live.ts:486-509]
- **Commands discovery**: `get_available_commands`, `get_available_thinking_levels` [src/lib/live.ts:527-530]
- **Session naming**: `set_session_name` [server/library.ts:174]
- **Protocol negotiation**: `negotiate_protocol {protocolVersion: 2}` [server/rpc.ts:120]
- **UI dialogs**: `set_ask_dialog {enabled: true}`, `set_event_filter` [server/rpc.ts:125-126]
- **UI responses**: `extension_ui_response` [src/lib/live.ts:371]

---

## Recommended Phasing

### Phase 1 (Minimal, S efforts)
- **Fork / branch**: add `get_tree`, render tree UI, navigate to `fork {entryId}`
- **Queue editing**: `remove_queued_message`, `promote_queued_message` (chips already visible)
- **Goals**: `goal {op, objective?, token_budget?}` (small RPC surface)
- **BTW side questions**: `btw {question}`, `get_btw_history` (small RPC surface)
- **Login**: `get_login_providers`, `login`, `logout` (RPC ready, low complexity)
- **HTML export**: `export_html {outputPath?}` (one RPC call)

### Phase 2 (Medium, M efforts)
- **Steering modes**: `set_steering_mode`, `set_follow_up_mode`, `set_interrupt_mode` (state toggles)
- **Compaction & handoff**: UI to call `compact`, `handoff`, toggle `set_auto_compaction` (blocking calls, requires progress UX)
- **Subagent panel**: subscribe, list, stream events, read transcripts on demand (complex state management)
- **Memory**: read `memory://` URLs for injection, UI sidebar for `learned.md` (integration with memory store)
- **MCP server management**: read/write `.omp/mcp.json`, CLI fallback for enable/disable (file-based, outside RPC)
- **Marketplace**: CLI delegation (no RPC); show installed via `get_available_commands`
- **Approval mode**: pass `--approval-mode` at spawn, render approval prompts (UI already handles `extension_ui_request`)
- **Voice/image roles**: dropdown to select, show TTS/STT model family (already model-role aware)

### Phase 3 (Large, L efforts, deferred per plan)
- **Collab attach**: `omp collab list --json`, open link (E2E encrypted WebSocket relay, separate relay server)
- **Share link**: encrypt + upload (E2E gzip+AES256-GCM, gist/blob fallback, non-trivial crypto)
- **Marketplace full management**: install/uninstall UI (disk I/O + plugin reloading, not RPC-native)

---

## Architecture Notes

### Why No Native RPC for Some Features

- **MCP/marketplace management**: registry lives on disk (`~/.omp/agent/mcp.json`, `~/.omp/plugins/`); omp watches files for live reload. RPC would require a write protocol (none exists) or CLI fallback.
- **Memory**: backend is pluggable (local/hindsight/mnemopi). Injection is automatic at startup; UI reads via `memory://` protocol URLs, not RPC.
- **Import from Claude**: omp stores exports in a portable format; RPC has no "read foreign export" command. Requires disk read + format parsing.
- **Collab**: separate relay protocol (E2E encrypted WebSocket); RPC cannot represent live guest list / permissions.
- **History search**: `history.db` is indexed by `SessionManager.list()` (SDK); no RPC search API. Use disk scanner for full-text search.

### Safe Defaults for Ambiguity

- **Approval mode**: pass `--approval-mode always-ask-cached` or `write` at spawn (safer than default `yolo`).
- **Thinking level**: default to `off` unless user sets a role with explicit `:level` suffix; avoid auto-promoting to `max`.
- **Cache warming**: default `off` (disabled); users opt in with `set_cache_warming {mode: "idle"}`.
- **Fast mode**: off by default; model may reject it and return `active: false` (Fireworks priority is provider-level, not session-level).

---

## Open Questions (Not Blocking Phase 1)

1. **Markdown export**: format to use? (Markdown with frontmatter? Raw text?) Implement as `get_messages_page` loop + formatting?
2. **Prompt templates**: User-defined slash commands—where stored? (Extensions/skills only; no RPC upload yet.)
3. **Diff viewer**: integrate `diff-match-patch` or delegate to `<code-diff>` web component?
4. **Memory sidebar**: when to refresh? (Watch for `auto_compaction_end` or on every message?)
5. **Subagent chat**: allow steering from guest table? (Requires `steer_subagent` RPC, already in spec.)

---

**Last updated**: 2026-11-04  
**omp version verified**: 18.16.0  
**anvil-web protocol**: RPC v2 (negotiated at handshake)
