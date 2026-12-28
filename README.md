# anvil-web

![The Anvil wordmark assembling over an animated ASCII background](docs/screenshots/hero.webp)

A browser UI for the omp coding agent. It runs on your own machine and lets you drive several chats from one page.

This is a personal tool. I built it for my own setup (Windows, Bun, Tailscale, a Google Workspace calendar) and I run it every day. It is public so you can read the code. I have not tried to make it a general product, and parts of it assume my machine.

![A finished chat: the prompt, three tool calls and an edit shown as a diff](docs/screenshots/chat.webp)

The screenshots use sample sessions in a throwaway home folder, not my own chats.

## Why it exists

I run several coding agents at once and want one place to see them. I also want to check on them from my phone without sitting at the desk. omp has a terminal UI. This is a web UI on top of the same binary, so everything omp can do is still the source of truth.

## How it works

- A Bun server starts one `omp --mode rpc-ui` child process per open chat and speaks omp's JSONL RPC protocol over stdio. Up to 8 chats stay live at once (`MAX_LIVE` in `server/rpc.ts`). The UI never imports omp, so upgrading omp upgrades the backend.
- The React UI talks to the server over `/api` and a WebSocket at `/ws`. Frames are keyed by session, and the server forwards omp's own events.
- The server has a hand-written MCP endpoint at `POST /mcp`. omp agents can use it to search and read sessions, list live chats, work with calendar events, read usage, read meeting notes, start and prompt other chats, and send me a push notification. It is JSON-RPC with no SDK, and it has 15 tools: 12 in `server/mcp.ts` and 3 chat tools (`start_chat`, `send_prompt`, `read_reply`) in `server/mcp-chat.ts`.
- Idle chats are compacted after 50 minutes, if they hold more than 100,000 tokens. This is a design choice. The Anthropic prompt cache lasts one hour, so compacting just before it expires means the next turn pays for a short context instead of rewriting a long one. The constants are `IDLE_COMPACT_MS` and `IDLE_COMPACT_MIN_TOKENS` in `server/rpc.ts`.
- Other parts: a session library with folders and tags, a calendar page, a GitHub panel that reads from the `gh` CLI, meeting transcription through a Python sidecar, a to-do list and timer, and Web Push. `docs/features.md` has the details for each.

## Design

I designed Anvil and built it, so the design decisions live in the code. The interface has two jobs: show me which of several agents needs me, and let me review what an agent changed without opening an editor.

### Review the change where it happened

An edit shows up in the chat as a code window with three views: Diff, File and Raw. File loads the current file and dims every line except the changed ones, so you see the edit in its context. When the code in a window changes, words slide to their new place, removed words blur out and new words blur in over 400 ms. Two or more edits to one file in a chat become history tabs on that window.

### One token set, two themes

Every colour is a token in `src/styles.css`. `DESIGN.md` lists the same tokens in front matter that a script can read, and `bun run design:check` flags a colour literal in a component when the file does not list it. Canvas and WebGL parts cannot read CSS variables, so `src/shell/colors.ts` holds both palettes for them.

Purple is the default. Mono has no hue, so syntax kinds differ by brightness, by weight (keywords and tags at 600) and by italics. Mono diff rows differ by brightness, and the `+` and `-` markers carry the meaning. `src/shell/contrast.test.ts` holds every syntax colour to 4.5:1 against the page, the card, the code panel and both diff row fills, in both themes.

![The same chat in the mono theme](docs/screenshots/chat-mono.webp)

### A pixel grid for every square

The charts are made of squares, so the squares follow one rule set. The base unit is 4 px. A cell is 8 or 12 px and the gap is a quarter of the cell. A chart is a whole number of cells wide and tall, so a bar is a stack of cells and never a stretched rectangle. Every chart has the same 45 px label gutter, which lines up the first columns across cards. Text sits on 16 or 20 px lines and rows are 36 px. `DESIGN.md` has the full rules.

![Overview: sessions today, this week and the current streak drawn as cell charts](docs/screenshots/overview.webp)

### Keyboard first

Ctrl+K opens one palette for actions and sessions. It highlights the matched letters, shows the project beside each session and lists its keys in the footer.

![The command palette showing actions and sessions that match "mo"](docs/screenshots/palette.webp)

### Phone

On a phone the sidebar becomes a bottom tab bar, and the code window title bar grows from 32 to 44 px under a coarse pointer. Taps can vibrate (`src/lib/haptics.ts`), and the app installs as a PWA.

<p>
  <img src="docs/screenshots/phone-home.webp" width="300" alt="Overview on a phone with the bottom tab bar">
  <img src="docs/screenshots/phone-sessions.webp" width="300" alt="The session list on a phone, grouped by day">
</p>

### Motion with an off switch

The wordmark and the ASCII background come from React Bits (TechText and GradientASCII), and they take their colours from the active theme. Settings has switches for animated backgrounds and the custom cursor. The background, the edit morph and the live blur-in all stop when your system asks for reduced motion.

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
