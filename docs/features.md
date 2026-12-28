# Feature notes

Details for each part of the UI. Paths under `~/.omp/agent/anvil-web/` are where the server keeps its own state.

## Design

Colours live in `DESIGN.md` (purple default, `mono` mode via Settings > Appearance). `bun run design:check` fails on a colour literal that `DESIGN.md` does not list; `bun test` checks WCAG contrast of both themes. Charts follow the pixel grid in `DESIGN.md` (8 or 12 px cells, gap = cell / 4, one 45 px label gutter). The logomark is `src/shell/Logomark.tsx`; the app icons in `public/icons/` are rendered from `public/icon.svg`.

