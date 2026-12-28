# anvil-web

![Anvil](docs/screenshots/hero.webp)

A browser UI for the [omp](https://github.com/can1357/oh-my-pi) coding agent. I run several agents at once and wanted one page to watch them, review their edits and check in from my phone. I designed and built it for my own setup, so parts of it assume Windows.

![A chat with an edit shown as a diff](docs/screenshots/anvil-diff.webp)

<p>
  <img src="docs/screenshots/anvil-diff-mono.webp" width="49%" alt="The same chat in the mono theme">
  <img src="docs/screenshots/anvil-palette.webp" width="49%" alt="Command palette">
</p>

![Overview](docs/screenshots/anvil-overview.webp)

<p>
  <img src="docs/screenshots/anvil-phone-home.webp" width="32%" alt="Overview on a phone">
  <img src="docs/screenshots/anvil-phone-sessions.webp" width="32%" alt="Sessions on a phone">
  <img src="docs/screenshots/anvil-phone-chat.webp" width="32%" alt="A chat on a phone">
</p>

Screenshots use sample sessions, not my own chats.

## How it works

- A Bun server runs one `omp --mode rpc-ui` process per chat, up to 8 at once. The UI never imports omp, so updating omp updates the backend.
- Idle chats over 100k tokens are compacted after 50 minutes, just before the one-hour prompt cache expires.
- `POST /mcp` gives agents 15 tools: search sessions, read calendar and usage, start and prompt other chats, send a push.
- Edits show inline as Diff, File or Raw views. Colours are tokens in `src/styles.css`, with a purple and a mono theme, and a test holds syntax colours to 4.5:1 contrast in both. Motion stops under reduced motion. Full rules in [DESIGN.md](DESIGN.md).

## Setup

Needs [omp](https://github.com/can1357/oh-my-pi) and [Bun](https://bun.sh).

```sh
bun install
bun run start    # http://127.0.0.1:4141
```

Settings are optional environment variables, listed in `.env.example`. Feature notes are in [docs/features.md](docs/features.md).

## Phone access

The server also listens on port 4142 for Tailscale. Run `tailscale serve --bg 4142`. That listener only answers requests carrying your own Tailscale login.

## Security

An agent in a chat can run shell commands as you. Keep this on a private network. Never use `tailscale funnel` with it. The MCP endpoint needs a bearer token and refuses browser requests.

## License

MIT. `src/components/reactbits/` is from [React Bits](https://reactbits.dev) under MIT + Commons Clause, Geist fonts are under the OFL, and `tools/zsd/` has its own license.
