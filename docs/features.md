# Feature notes

Details for each part of the UI. Paths under `~/.omp/agent/anvil-web/` are where the server keeps its own state.

## Design

Colours live in `DESIGN.md` (purple default, `mono` mode via Settings > Appearance). `bun run design:check` fails on a colour literal that `DESIGN.md` does not list; `bun test` checks WCAG contrast of both themes. Charts follow the pixel grid in `DESIGN.md` (8 or 12 px cells, gap = cell / 4, one 45 px label gutter). The logomark is `src/shell/Logomark.tsx`; the app icons in `public/icons/` are rendered from `public/icon.svg`.

## Security

**Security**: two listeners share the same routes. `127.0.0.1:4141` is loopback only: `/api` and `/ws` answer only for
`127.0.0.1`/`localhost`/`[::1]` at that port, and refuse any request carrying `X-Forwarded-For` or `Tailscale-*` headers.
`127.0.0.1:4142` (PORT+1) is the Tailscale Serve target: it answers only for this machine's Tailscale name and always
requires your login in `Tailscale-User-Login` (added by Serve for tailnet users), so shared devices and other accounts are
refused. Both listeners accept only same-origin browser requests (cross-site fetches and Origin-less writes are refused).
**Never use `tailscale funnel`**: it publishes the app to the internet (it gets no identity header and is refused, but the
exposure is not worth it). The meeting summary chat runs with all tools off and asks for every approval, because the
transcript is other people's speech.

## Library

**Library** (`/` anywhere, or *All sessions* in the sidebar) lists the same sessions as `omp -r` → All projects.
It has full-text search over titles, messages and paths.
- Rename runs through omp's RPC `set_session_name` (a live Anvil chat answers it; a closed session is resumed in a short-lived
  headless `omp --mode rpc`). Pin writes `~/.omp/agent/session-pins.json` directly: omp has no pin command. A rename or
  delete is refused while another omp process (e.g. a terminal) has that session open (`omp session lease`).
- Folders are Anvil-only, stored in `~/.omp/agent/anvil-web/library.json` together with the manual order of
  Pinned and each folder. Create a folder with the folder icon next to *All sessions*. To file a session, drag it
  onto a sidebar branch (Pinned or a folder) or use its "Move to…" menu. Drag sessions up and down inside Pinned
  or a folder to arrange them, in the sidebar or in the Library.
- Right-click any session (in the Library or the sidebar), or use its `…` button, for Open, Pin, Rename,
  Move to folder and **Archive**. Right-click a folder or project (sidebar branch header or Library chip) for
  Open, Rename, **Archive** and Delete; folder and project pages also have an Archive button. An archived
  folder or project disappears with all its sessions. Everything archived lives in the **Archive** view
  (sidebar, bottom), where folders and projects get a Restore button. Archive is Anvil-only: `omp -r` still lists them.
- **Tags** (session menu → *Tags…*): Anvil-only labels, shown on rows, searchable, listed in the sidebar *Tags* section.
- **Delete permanently…** removes the session file and its artifacts from disk, so `omp -r` loses it too. Refused
  while the session is open in Anvil or in another omp process.
- **Export** (session menu, live session context menu, file view header): HTML (omp's own `--export`), Markdown or JSON.
- **Folder defaults** (folder page or folder menu → *Defaults…*): model, thinking level and approval mode used by
  *New session here*. Continuing a session in that folder reuses only its approval mode, because omp restores the
  model and thinking level itself.

## Temporary chat

**Temporary chat** (Home → *Temporary, not saved*): omp runs with `--no-session`. Nothing is written, so the session
can't be exported or forked, and it is gone when it ends.

## Ctrl+K

**Ctrl+K** opens the command palette: actions, live sessions, sessions (title fuzzy match + full-text hits), folders,
projects, tags. **?** lists every keyboard shortcut.

## Past sessions

Open a past session from the Library to read it. **Continue session** resumes it in a new omp process. Do not
continue a session that is also open in a terminal, because omp would fork it into a new file.

## End

**End** in the session header stops that omp process.

## Message actions

**Message actions** (hover a message, always visible on phones, or right-click): *Copy* everywhere; on your messages
*Edit & resend* (omp `branch`: the chat moves to a new session file that ends before the message, and the text lands in
the composer) and *Fork from here* (omp `fork`: this process continues in a new file holding the conversation up to and
including that exchange; the original file is untouched); on the last reply *Regenerate*. They are disabled while the
agent runs. Code blocks have their own copy button.

## Typing while the agent works

**Typing while the agent works**: Enter sends a *steer* (omp picks it up at the next tool boundary), Alt+Enter queues a
*follow-up* for after the turn. Queued messages show as chips above the composer; remove them, or send a follow-up now.
Stop stays next to the hint.

## Context tools

**Context tools** (layers button in the session header): *Compact now*, *Auto-compact* toggle, *Handoff to new session*.

## Terminal sessions

**Terminal sessions** (`omp` running in a terminal): listed under Live with a *terminal* badge and shown read-only, refreshing
as the terminal writes. Detection asks `omp session lease` (read-only, never takes the lease) for recently changed sessions; a terminal
appears after its first write. *Continue* is refused for a session another omp holds (omp would copy it into a new file).
**Take over** closes that terminal's omp (found with Windows Restart Manager, which names the process holding the session
file open; the `omp.exe` launcher tree is killed so the terminal returns to its prompt) and continues the chat here in the
same file. It is disabled while the terminal wrote in the last 15 s, so a running turn is never cut off. To go back to the
terminal, press *End* in Anvil first, then `omp -r`.

## Push notifications

**Push notifications** (Settings → Notifications → *Turn on*, once per device): Web Push through the service worker, so they
arrive with the app closed. Sent for a finished or failed run, an agent question or approval (stays until tapped), and a
meeting summary. Not sent for a chat open in a visible tab on any device (tabs report what they show over `/ws`). Tapping
opens that chat (or its saved file once the run has ended), via `/#key=…&file=…&cwd=…`. VAPID keys and subscriptions live in
`~/.omp/agent/anvil-web/push.json`; messages go through the browser's push service (FCM on Android), encrypted. Needs the
https Tailscale address or localhost. Android vibrates per kind (approvals and failures longer).

## Haptic feedback

**Haptic feedback** (Android; Settings toggle): short vibrations on send, stop, menus, message actions, answering a dialog,
error/success toasts, and when a run you are watching finishes.

## Side panel

**Side panel** (panel button in the session header; open state and tab are remembered; a sheet on phones):
- *Subagents*: live list of task agents (status, current tool, tools/tokens/cost); click a row for its messages, X cancels a running one.
  omp only reports subagents that run while the chat is open here, so finished ones disappear after a page reload.
- *Goal*: create (objective + optional token budget), pause, resume, drop. If goals are off, omp's error shows with the
  fix: `omp config set goal.enabled true`.
- *Side*: ask `btw` questions that stay out of the transcript; answers stream in and the history is kept by omp.

## !cmd in the composer

**`!cmd` in the composer** runs a shell command through omp (`bash`) and shows it as a bash row; Stop aborts it.

## Diff view in tool chips

**Diff view in tool chips**: expanding an `edit` (any format), `write` or `ast_edit` chip shows the diff omp returned (changed
lines coloured, line numbers, long unchanged runs folded behind *show N lines*; a `write` shows the file as added lines, 400 at a
time). *show raw* gives the plain args and result. Chips without a derivable diff keep the plain view.

## Files

**Files** tab in the side panel (also in read-only past sessions): browse the session's folder, filter, preview code with line
numbers, Markdown, images, and HTML/SVG in a sandboxed iframe (scripts may run, but with no network, no cookies and no access to
this app). Copy path, download, open raw. In a live chat, files its edit/write calls changed get a dot and an open file reloads
after each change. `/api/fs/list|read` only serve folders omp already knows (a session's cwd or a live chat), never outside them;
text up to 1 MB, images up to 10 MB. `.git` and `node_modules` are hidden until the eye button is toggled.

## GitHub

**GitHub** page and Home strip: profile, contribution heatmap (grey heat scale, year switcher, arrow keys read each day), languages
with simple-icons logos, recent repos, and a Lanyard profile card (plain card without WebGL or when the browser blocks the
canvas; `?nowebgl` forces it). Data comes from the logged-in `gh` CLI (`/api/github/profile|contributions|languages|repos`,
10 min cache, `?refresh=1`, gh errors surface as 502); the token never leaves gh. three.js is served as a separate module
(`/api/github/lanyard.js`, built on first use) so it is not in the main bundle.

## Calendar

**Calendar** page and Settings card: next 14 days of the primary Google Workspace calendar (agenda by day,
now-line, Join for Meet links, attendees and your RSVP). Access is only through Google's Workspace CLI (`~/bin/gwscli.exe`,
`ANVIL_GWSCLI` overrides): sign in once with `gwscli auth login calendar`; until then the page shows these steps. Anvil holds no
OAuth code or tokens and keeps events in memory only (2 min cache, `?fresh=1` at most every 15 s); the reminder lead (Off, 1, 5,
10, 15 min) is the only thing written, to `~/.omp/agent/anvil-web/calendar.json`. Writes (new event, move, delete, RSVP) always
open a confirm dialog first, with an "Email guests" box when others are invited. When gwscli pauses for its own approval
(`approval_choice` on stderr) the process is parked, Google's question is shown with Allow once / Don't allow, and nothing is
ever answered for you; an unanswered prompt is denied after 2 minutes. A server timer pushes one notification per event at the
lead time, with no tab open; tapping it opens the Meet link (its Calendar button opens the agenda). A recording that starts
during an event takes the event's title, and the attendees and agenda join the summary prompt as untrusted calendar data.

## MCP endpoint

**MCP endpoint** (`POST /mcp` on the loopback listener only, `server/mcp.ts` + `server/mcp-chat.ts`): Streamable HTTP, JSON
responses, bearer token from `~/.omp/agent/anvil-web/mcp-token` (created on first use), requests with an `Origin` header are
refused. Registered for omp in `~/.omp/agent/mcp.json` as server `anvil`. Tools: `search_sessions`, `read_session`,
`list_live`, `update_session`, `list_events`, `create_event`, `move_event`, `coding_plan`, `usage`, `list_meetings`,
`read_meeting`, `push`, `start_chat`, `send_prompt`, `read_reply`. No delete tools. `send_prompt` refuses a busy chat, so an
agent cannot prompt its own running chat; omp asks before `start_chat` and `send_prompt` (`tools.approval` set to `prompt`).

## Coding windows

**Coding windows** (Home Planner, `GET /api/coding`, `server/coding.ts` + pure `server/planner.ts`): every 5 min the server reads
`omp usage` (5h and weekly per Anthropic account), 14 days of `omp usage --history` (burn rate, busy hours, last week's unused
capacity) and your meetings, then: sets omp's `auth.accountPolicies` priority so new sessions use the account whose weekly
capacity expires soonest (overwrites hand-set Anthropic priorities); shows budget, resume-at and expiring leftover on Home and
"Last week: N% unused" under each Account load row; keeps up to 6 coding blocks on the primary calendar (marked
`anvil:coding-block` in the description, Free, Grape colour, no reminders). Blocks are moved and retitled, never deleted:
spares are parked on 2000-01-01, because Google asks a human before every delete (and before any agent write to a secondary
calendar). A block you drag or resize in the Planner is pinned (`POST /api/coding/pin|unpin`, stored in
`~/.omp/agent/anvil-web/coding.json`, `ANVIL_CODING_FILE` overrides) and the planner plans around it instead of moving it back.
Pushes: all accounts busy, accounts refilled, weekly leftover expiring (max one per kind per 2 h, busy hours only).

## Overview

**Overview (Home)**: KPI tiles, New session, **Planner** (Day / 3 days / Week time grid of the primary calendar: drag an empty
slot to create an event, drag or resize to move it, 15 min snap, Esc cancels; changes write to the real calendar),
**Focus** (pomodoro timer beside a to-do list; to-dos in `~/.omp/agent/anvil-web/todos.json`, `ANVIL_TODOS_FILE` overrides),
Live agents, **Account load** (per account: last 24 h, 5-hour and weekly use; *Add account* runs `omp login anthropic` on the
server and shows its sign-in link, then you paste the code back; the code is never logged), session activity charts and the
GitHub strip.

## Skills

**Skills** (sidebar → Skills): every omp skill with its description, search, All / On / Off / Manual filters and your own
groups (`~/.omp/agent/anvil-web/skills.json`, `ANVIL_SKILLS_FILE` overrides). The switch edits omp's `skills.ignoredSkills`
and applies to new sessions. 

## Toasts

**Toasts** (bottom-right, full-width on phones, max 3 at once, swipe or wait to dismiss): omp notices show as toasts (errors stay
until dismissed). A finished run shows *"<title> finished · Open"* when you are on another view; a hidden tab gets the push
notification instead.

## Prompt outline

**Prompt outline**: in a chat or past session with a wide enough column, a column of ticks at the left marks your prompts;
hover or focus it for the list and click one to scroll to it. The header's context button opens the token breakdown.

## Dictation and read aloud

**Dictation and read aloud**: the mic pill inside the composer records (tap, or hold and slide left to cancel), sends the clip
to `/api/transcribe` and appends the text to your draft. If the model is still loading the error toast has a *Retry* button.
Message actions have *Read aloud*: Kokoro-82M (`kokoro-onnx`) on the meetings sidecar, `POST /api/tts`, English voices
only. Code blocks, tables, links and markdown markers are skipped; text is read sentence by sentence with the next part
synthesised while the current one plays. Pick the voice and speed in Settings → Read aloud. The model (~330 MB) lives in
`~/.omp/agent/anvil-web/tts/` (`ANVIL_TTS_DIR` overrides) and downloads on first use. GPU needs
`pip install --user kokoro-onnx onnxruntime-gpu==1.23.2` (CUDA 12 build; 1.24+ needs CUDA 13) plus CUDA 12 and cuDNN 9 DLLs;
without them it runs on the CPU. If the sidecar fails, the browser's own voice reads instead.
The mic needs a secure context: `localhost` or the Tailscale https URL.

## Approval mode per session

**Approval mode per session**: the New session card (also the folder page) and *Continue session* have an approval picker
(`--approval-mode`): *Inherit* (omp config, or the folder's default), *Always ask*, *Ask once per file*, *Ask before commands*
(`write`: reads and writes are free), *Yolo*. A live chat shows the chosen mode as a badge in its header.

## Fast / slow mode and cache warming

**Fast / slow mode and cache warming** are in the context tools menu (layers button). Slow mode is disabled when the model does
not support it. omp does not report the cache warming mode, so the menu assumes omp's default (`idle`) until you change it.

## Install as an app (PWA)

**Install as an app (PWA)**: `/manifest.webmanifest` + `/sw.js` (caches only the app shell for offline launch; `/api` and `/ws`
are never cached). Browsers offer *Install* on `localhost` or over https, i.e. the Tailscale https URL; plain `http://<lan-ip>`
cannot be installed and has no service worker. Icons are in `public/icons/` (source `public/icon.svg`).

## Local Models

**Local Models** (sidebar → Local Models): lists the models in `~/llama.cpp/start-local.ps1` (`ANVIL_LLAMA_DIR` overrides
the folder), starts one through that launcher (it closes GPU-heavy apps first, and Anvil asks before it does), shows GPU
memory and the server log, and starts a chat on `llama.cpp/<alias>` once the server answers on port 8181. *Stop* ends
`llama-server`, including one started from a terminal. The server keeps running when Anvil restarts.

## Browser Tabs

**Browser Tabs** (sidebar → Browser Tabs, under Local Models): shows whether the OMP browser relay and its Edge Beta extension
are connected, plus tab and hibernated counts from `127.0.0.1:9224` (polled every 5 s). Each action button starts a new chat
in your home folder that runs the `tabs` omp skill: Organize, What can I close?, Hibernate, Log only
or Status. *Open latest log* opens the newest file in `~/Documents/TabLogs`.

## Meetings

**Meetings** (sidebar → Meetings): a Python sidecar (`meetings/sidecar.py`) polls Windows' microphone consent store every 2 s
(`HKCU\…\CapabilityAccessManager\ConsentStore\microphone`, the same signal Notion's meeting notes use). A browser holding the
mic while a window titled `Meet - …` / `Google Meet` is open starts recording on its own; a browser or Zoom/Teams holding the
mic without a Meet window only shows a *Transcribe this call?* toast. Recording stops 15 s after the mic is released, or on *Stop*.
It captures a microphone (“You”) and the default output's WASAPI loopback (“Others”). The mic follows the device the meeting
app really uses (its active capture session), else the default communications mic. A default-device change, a Bluetooth
headset dropping, or a dead stream reopens capture inside the same recording within about a second (gap filled with silence,
logged as `<speaker> device: …` in `recorder.log`); a mic recording digital silence while the call uses another one is
re-picked, then shown as a warning. Both channels are transcribed live with local faster-whisper (GPU `large-v3-turbo` when
CUDA works, else CPU `small`; the first run downloads the model, ~1.6 GB) in 20 s windows. When the meeting ends,
`meetings/final_pass.py` re-transcribes the lossless audio (Silero VAD clips, per-clip English/Urdu, batched beam-5 decode,
caption-hallucination and echo filters) and its transcript replaces the live one; if it
fails, the live transcript is kept. `transcript.md` is written to `~/.omp/agent/anvil-web/meetings/<id>/` and a new chat in
the *Meetings* folder gets the transcript and a summary prompt (decisions, action items, open questions). Once summarised,
the meeting and its chat are renamed `YYYY-MM-DD HH:MM · <topic>` (the summary's `Topic:` line; without one, the detected
title). Nothing is lost to crashes: chunks are fsynced every 20 s; if the recorder dies or stalls (no chunk for 90 s) it is
restarted and resumes the same meeting and timeline (up to 4 restarts in 10 minutes); a meeting a server or PC crash left
unfinished is transcribed and summarised at the next start. Audio is always kept: each channel's chunks are joined into
`mic.opus` / `sys.opus` (Opus 24 kb/s, ~11 MB per channel-hour). `recorder.log` in the meeting folder holds every recorder
error, device switch, final-pass result and the per-channel counts (chunks, silent, failed, lines); a meeting with no speech
shows those counts as its error. Settings live in `~/.omp/agent/anvil-web/meetings/settings.json`. Needs `python` on PATH
(or `ANVIL_PYTHON`) with `faster-whisper`, `pyaudiowpatch`, `pycaw`, `scipy`, `psutil`, and `ffmpeg`/`ffprobe` on PATH.
Tell participants you are recording. Meet is recognised from the *active tab's* window title, so keep the Meet tab in front
when you join. Manual test: join a Meet call (or any Meet lobby with the mic allowed), then check the header pill and
`python meetings/sidecar.py --probe` (it also prints the current mic/loopback picks and why).
- **Language** (Meetings → settings): *English + Urdu* is the default. Each utterance is detected separately and transcribed in
  its own language, so Urdu stays verbatim in Urdu script (marked "Urdu" in the transcript) instead of being machine-translated.
  Whisper reports spoken Urdu as Hindi, so Hindi counts as Urdu; when detection is unsure, both decodes run and the more
  confident one is kept. The summary chat answers in English and lists every Urdu passage with an English translation.
  Dictation in the composer uses the same setting.
