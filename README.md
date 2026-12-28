# anvil-web

A browser UI for the omp coding agent. It runs on your own machine and lets you drive several chats from one page.

This is a personal tool. I built it for my own setup (Windows, Bun, Tailscale, a Google Workspace calendar) and I run it every day. It is public so you can read the code. I have not tried to make it a general product, and parts of it assume my machine.

## Why it exists

I run several coding agents at once and want one place to see them. I also want to check on them from my phone without sitting at the desk. omp has a terminal UI. This is a web UI on top of the same binary, so everything omp can do is still the source of truth.

## How it works

- A Bun server starts one `omp --mode rpc-ui` child process per open chat and speaks omp's JSONL RPC protocol over stdio. Up to 8 chats stay live at once (`MAX_LIVE` in `server/rpc.ts`). The UI never imports omp, so upgrading omp upgrades the backend.
- The React UI talks to the server over `/api` and a WebSocket at `/ws`. Frames are keyed by session, and the server forwards omp's own events.
- The server has a hand-written MCP endpoint at `POST /mcp`. omp agents can use it to search and read sessions, list live chats, work with calendar events, read usage, read meeting notes, start and prompt other chats, and send me a push notification. It is JSON-RPC with no SDK, and it has 15 tools: 12 in `server/mcp.ts` and 3 chat tools (`start_chat`, `send_prompt`, `read_reply`) in `server/mcp-chat.ts`.
- Idle chats are compacted after 50 minutes, if they hold more than 100,000 tokens. This is a design choice. The Anthropic prompt cache lasts one hour, so compacting just before it expires means the next turn pays for a short context instead of rewriting a long one. The constants are `IDLE_COMPACT_MS` and `IDLE_COMPACT_MIN_TOKENS` in `server/rpc.ts`.
- Other parts: a session library with folders and tags, a calendar page, a GitHub panel that reads from the `gh` CLI, meeting transcription through a Python sidecar, a to-do list and timer, and Web Push. `docs/features.md` has the details for each.

## Requirements

- [omp](https://github.com/can1357/oh-my-pi) on your PATH
- [Bun](https://bun.sh)
- Windows. The terminal takeover, the meeting recorder and the autostart script use Windows APIs. The core chat UI does not, but I have only run it on Windows.
- Optional: Tailscale for phone access, `gh` for the GitHub panel, Python for meetings, a Google Workspace CLI (`gwscli`) for the calendar.

## Setup and run

```sh
git clone <this repo> anvil-web
cd anvil-web
bun install
cp .env.example .env      # optional; every value has a default
bun run start             # http://127.0.0.1:4141
```

`bun run dev` restarts the server when a file changes. Run `bun run typecheck` to check types and `bun test` for the tests.

To start it at logon on Windows, run `powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1`. Add `-Remove` to undo it.

## Phone access

The server listens on `127.0.0.1:PORT` (default 4141) and on `127.0.0.1:PORT+1` (4142). Point Tailscale Serve at the second one:

```sh
tailscale serve --bg 4142
tailscale serve status     # prints the https address for this machine
tailscale serve reset      # turn it off
```

The server asks `tailscale status --json` for this machine's name and the account that owns it. Nothing about your tailnet is stored in the repo or in config. The 4142 listener only answers requests for that name that carry your own Tailscale login. If Tailscale is missing or logged out, that listener refuses everything and the loopback one keeps working.

## Configuration

All settings are optional environment variables. Bun reads `.env` on start. `.env.example` lists them.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4141` | Loopback port. The Tailscale Serve target is `PORT+1`. |
| `ANVIL_HMR` | off | `1` turns on Bun's dev server with hot reload. Only works on `localhost`. |
| `ANVIL_PREVIEW` | off | `1` stops the background writers (calendar, coding blocks) so a second copy cannot fight the main one. |
| `ANVIL_MCP_TOKEN_FILE` | `~/.omp/agent/anvil-web/mcp-token` | Where the MCP bearer token is kept. |
| `ANVIL_CALENDAR_FILE` | `~/.omp/agent/anvil-web/calendar.json` | Calendar reminder settings. |
| `ANVIL_CODING_FILE` | `~/.omp/agent/anvil-web/coding.json` | Pinned coding blocks. |
| `ANVIL_TODOS_FILE` | `~/.omp/agent/anvil-web/todos.json` | To-do list. |
| `ANVIL_SKILLS_FILE` | `~/.omp/agent/anvil-web/skills.json` | Skill groups. |
| `ANVIL_PUSH_FILE` | `~/.omp/agent/anvil-web/push.json` | Web Push keys and subscriptions. |
| `ANVIL_MEETINGS_DIR` | `~/.omp/agent/anvil-web/meetings` | Recordings, transcripts and settings. |
| `ANVIL_TTS_DIR` | `~/.omp/agent/anvil-web/tts` | Read-aloud model files. |
| `ANVIL_GWSCLI` | `~/bin/gwscli.exe` | Path to the Google Workspace CLI used for the calendar. |
| `ANVIL_LLAMA_DIR` | `~/llama.cpp` | Folder with `start-local.ps1` for the Local Models page. |
| `ANVIL_PYTHON` | `python` | Python for the meetings sidecar. |
| `ANVIL_SIDECAR` | `meetings/sidecar.py` | Sidecar script. |
| `ANVIL_FINAL_PASS` | `meetings/final_pass.py` | Final re-transcription script. |

## Security

- The MCP endpoint needs a bearer token. It is 32 random bytes, created on first use, stored in `ANVIL_MCP_TOKEN_FILE` and compared in constant time. Any request that carries an `Origin` header is refused with 403, so a web page cannot call it. It is served on the loopback listener only.
- `/api` and `/ws` accept only same-origin requests. The loopback listener refuses anything with `X-Forwarded-For` or `Tailscale-*` headers. The Tailscale listener requires your Tailscale login.
- An agent running in a chat can run shell commands with your user rights, as it can in the omp terminal UI. There is no user system here. This is meant for a private network and one person.
- Do not expose it to the internet. Never use `tailscale funnel` with it.
- Meetings record audio from your microphone and the call. Tell the other people.

## Third-party code

`src/components/reactbits/` holds components from [React Bits](https://reactbits.dev) by David Haz under the MIT + Commons Clause license (`src/components/reactbits/LICENSE.md`), which allows them as part of this app but not redistributing them on their own. Geist fonts in `src/fonts/` are under the SIL Open Font License (`src/fonts/OFL.txt`). `tools/zsd/` carries its own `LICENSE`.

## License

My code is MIT, see [LICENSE](LICENSE). The third-party code above keeps its own license.
