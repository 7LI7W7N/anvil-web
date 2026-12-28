---
version: alpha
name: Anvil
description: Dark, square-cornered web interface for omp coding sessions. Purple by default, monochrome as a Settings option.
x-zsd:
  profile: "0.1"
  kind: project
  source:
    method: authored
    captured: 2026-11-01
    paths:
      - src/styles.css
      - src/shell/colors.ts
  review:
    status: draft
  intent:
    audience: One developer who runs and reviews omp sessions in a browser.
    primary-task: Start, read, and steer coding sessions.
    character: Dense, square, dark. Brightness and weight carry the hierarchy.
    density: compact
    theme: dark
  preferences:
    must-use:
      - Every color comes from a token in src/styles.css or, for canvas and WebGL props, from src/shell/colors.ts.
      - Radius 0 on every element.
    must-avoid:
      - Rounded corners.
      - Light theme.
  implementation:
    token-source: src/styles.css
    style-sources:
      - src/styles.css
    checks: design-check.config.json
  modes:
    mono:
      colors:
        primary: "#D4D4D4"
        on-primary: "#0A0A0A"
        primary-hover: "#FFFFFF"
        primary-mid: "#8C8C8C"
        accent-soft: "#F5F5F5"
        accent-hover: "#BDBDBD"
        background: "#0A0A0A"
        surface: "#141414"
        raised: "#1A1A1A"
        heading: "#FFFFFF"
        on-surface: "#E5E5E5"
        outline: "#2E2E2E"
        muted: "#A3A3A3"
        faint: "#9E9E9E"
        highlight: "#303030"
        ok: "#B8B8B8"
        warn: "#D6D6D6"
        error: "#FFFFFF"
        placeholder: "#A3A3A3"
        code-ink: "#E5E5E5"
        selection: "#FFFFFF4D"
        field-focus: "#F5F5F557"
        badge-ink: "#F5F5F5"
        badge-from: "#FFFFFF33"
        badge-to: "#FFFFFF24"
        glow: "#FFFFFF0A"
        quote-line: "#4A4A4A"
        dim: "#A3A3A3"
        nav-marker: "#4A4A4A"
        live-idle-side: "#9E9E9E"
        live-active-side: "#F5F5F5"
        gradient-deep: "#1A1A1A"
        ok-surface: "#1F1F1F"
        error-surface: "#2B2B2B"
        heat-0: "#1C1C1C"
        heat-1: "#303030"
        heat-2: "#575757"
        heat-3: "#8F8F8F"
        heat-4: "#E5E5E5"
        heat-now: "#FFFFFF"
        heat-alert: "#FC7840"
        syn-kw: "#FFFFFF"
        syn-tag: "#F2F2F2"
        syn-fn: "#E6E6E6"
        syn-type: "#D9D9D9"
        syn-num: "#CCCCCC"
        syn-var: "#CCCCCC"
        syn-prop: "#C4C4C4"
        syn-meta: "#BDBDBD"
        syn-attr: "#B8B8B8"
        syn-str: "#B0B0B0"
        syn-punct: "#A0A0A0"
        syn-com: "#8F8F8F"
        syn-add: "#FFFFFF"
        syn-del: "#A8A8A8"
        syn-add-bg: "#242424"
        syn-del-bg: "#101010"
        code-frame: "#1A1A1A"
        code-panel: "#050505"
        code-gutter: "#5E5E5E"
colors:
  primary: "#A855F7"
  on-primary: "#120F17"
  primary-hover: "#B66CF9"
  primary-mid: "#7C3AED"
  accent-soft: "#CF9DFF"
  accent-hover: "#B497CF"
  background: "#0C0B10"
  surface: "#141319"
  raised: "#1A1920"
  on-surface: "#DEDCE4"
  outline: "#26242E"
  heading: "#F7F7F8"
  muted: "#A3A0AD"
  faint: "#8C8996"
  highlight: "#2A2833"
  ok: "#4ADE80"
  warn: "#FBBF24"
  error: "#F87171"
  placeholder: "#A09DAB"
  code-ink: "#DCCDF2"
  selection: "#A855F76B"
  field-focus: "#BE8EFF57"
  badge-ink: "#E2CBFFE6"
  badge-from: "#B570FF33"
  badge-to: "#9750E624"
  glow: "#A855F70A"
  quote-line: "#A855F773"
  dim: "#AAAAAA"
  nav-marker: "#4A4258"
  live-idle-side: "#8B8A9B"
  live-active-side: "#A78BFA"
  gradient-deep: "#2A0F5E"
  ok-surface: "#14231A"
  error-surface: "#2A1518"
  heat-0: "#1A1920"
  heat-1: "#2E2B38"
  heat-2: "#4A4558"
  heat-3: "#7A6E96"
  heat-4: "#B79CF0"
  heat-now: "#A855F7"
  heat-alert: "#FC7840"
  picker-text: "#F5F5F5"
  line-subtle: "#FFFFFF0F"
  line-strong: "#FFFFFF17"
  ghost-hover: "#FFFFFF1A"
  ghost-track: "#FFFFFF08"
  hover-edge: "#FFFFFF2E"
  tab-hover: "#FFFFFF0F"
  code-wash: "#FFFFFF0D"
  tab-ink: "#F5F5F594"
  shadow-soft: "#00000033"
  shadow-tab: "#00000059"
  shadow-menu: "#00000080"
  card-text: "#F5F5F5"
  menu-highlight-line: "#FFFFFF33"
  syn-kw: "#C8A2FF"
  syn-fn: "#B2BDE6"
  syn-type: "#D6BDE6"
  syn-str: "#A7C2A9"
  syn-num: "#D8BC99"
  syn-com: "#908D9E"
  syn-var: "#D9BCCB"
  syn-prop: "#A8C0D4"
  syn-tag: "#D2A3BE"
  syn-attr: "#B9B0DC"
  syn-punct: "#9D99AB"
  syn-meta: "#A99EC4"
  syn-add: "#8FD8A6"
  syn-del: "#F5A3A3"
  syn-add-bg: "#14291D"
  syn-del-bg: "#2D1619"
  code-frame: "#18171F"
  code-panel: "#08070B"
  code-gutter: "#625F6E"
typography:
  body-md:
    fontFamily: "Geist, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.55
  code-md:
    fontFamily: "Geist Mono, monospace"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  none: 0px
---

# Anvil

## Overview

Colors only. Layout, type, and spacing live in `src/styles.css`. The default theme is purple. The `mono` mode is grey only and is chosen in Settings > Appearance, which sets `data-theme="mono"` on `<html>`.

## Colors

`primary` is the accent. `on-primary` is the label on a `primary` fill: white on `#A855F7` is 3.96:1, `#120F17` is 4.80:1. Roles that differ between themes are listed in `x-zsd.modes.mono`. Values shared by both themes (white alpha washes, shadows) appear once in `colors`. Canvas and WebGL props cannot read CSS variables, so `src/shell/colors.ts` holds both palettes. `src/components/reactbits` is third-party code and is not checked.

## Typography

Geist for interface text, Geist Mono for code.

## Layout

Spacing follows `src/styles.css`.

## Elevation & Depth

Shadows are black at `shadow-soft`, `shadow-tab`, and `shadow-menu`.

## Shapes

Radius is `none` everywhere.

## Pixel grid

Every square the UI draws (chart cells, sparkbars, heatmaps, the 24 h load strip, the Focus bar, legend swatches, status squares, the planner now-marker) follows one rule set. Tokens: `--pix-s`, `--pix-m` in `src/styles.css`; helpers: `src/shell/pixel.tsx`; measurements: `docs/ui-research/round3/pixel-grid.md`.

- Base unit 4 px. Cell sizes: S = 8 px, M = 12 px. The gap is always cell / 4 (2 px, 3 px), so cell : gap is exactly 4 : 1. Pitch (cell + gap) is 10 or 15 px.
- A chart's width and height are whole pitches minus one gap. Cells are never stretched: a bar is a stack of cells.
- S is for legend swatches, status squares, markers, KPI sparkbars (narrow cards) and phones. M is the chart cell on desktop. One cell size per chart, and every chart in a card column shares it at a breakpoint.
- Width-fitting charts (year heatmaps, session chart, weekday grid, 24 h strip, Focus bar) take the largest of M, S whose columns fit, never a fractional size. A heatmap that still does not fit at S keeps only its latest weeks. Charts are left-aligned on the label gutter; leftover width goes to the right or to the stat column beside the chart.
- Labels sit on the grid: every chart has the same 45 px label gutter (3 M pitches, `LEAD` in src/shell/pixel.tsx) whatever its cell size, so first cell columns line up across cards; row labels are right-aligned in it, month and hour labels sit on a cell column, y-axis ticks are centred on a cell row, axis text is 11 px on a 16 px line. Chart cards that show figures put each label and value on one line centred on cell rows 1, 4 and 7 of a 7-row chart.
- Rows and lines are multiples of 4 px: text lines 16 or 20 px, rows 36 px (20 + 16) with 12 px between. Code rows are the one exception: 22 px, which is 13 px Geist Mono at the 1.7 ratio that reads comfortably in a long file. Everything that belongs to one line (name, badge, cells, meter bar, dot) is centred on that line's centre; text on the second line shares one baseline.
- Use `pix-s` / `pix-m` (sets `--cell`, `--gap`, `--pitch`), `pix-fit` with an inline `--cell`, and `pix-cell` for one square. Do not write a square size in px in a component.

## Code windows

Tool calls in the chat show code in `CodeWindow` (`src/code/CodeWindow.tsx`); `src/code/highlight.ts` tokenises it and `src/code/morph.ts` animates edits. `CodeBody` is the gutter and rows alone, for stacking a command above its output.

- Frame: radius 0 everywhere. The outer frame is `--color-code-frame` (a step lighter than `surface`) with a hairline border and holds the title bar. The code sits on its own darker inset panel, `--color-code-panel`, with a 1 px hairline, 4 px from the frame on the left, right and bottom (the 4 px unit). A terminal window has the same frame; its command and output stack inside the one panel. There is no shadow: on a dark page it does not read.
- Title bar: 32 px (44 px under a coarse pointer). Left to right: three 8 px grey squares (pixel grid S cell), the kind icon (file, terminal, code), the path (cut from the left, full text in the tooltip) or command, an optional `subtitle` (secondary text, shrinks first), the language and the line count (both hidden under 640 px so the title keeps its room), an optional `status` ("done", "exit 23 · 3.25s"), an optional `TitleSwitch` (`views`, `view`, `onView`: Content / Diff / Raw, a segmented group of `aria-pressed` buttons), `actions`, then wrap, copy and expand. `tabs`, `tab` and `onTab` add a strip under the bar for per-file history: horizontal scroll, arrow keys move, the active tab has a 1 px accent underline like the side panel's tabs.
- Rows: 13 px Geist Mono (`font-mono`) on a 22 px line. Panel padding: 12 px above, 16 px below, 16 px right; the gutter has 12 px either side of its right-aligned tabular numbers. Numbers use `--color-code-gutter`, the number of the live caret row and the hovered row use `muted`. The numbers are decorative (`aria-hidden`; the row text carries the meaning), so the contrast test holds them to 2.5:1 on the panel, not 4.5:1, and requires them to stay dimmer than `faint`. The body scrolls inside a 384 px cap (`data-lenis-prevent`) until expanded. Above 2,000 lines only the first (last, while live) 2,000 render, with a "Show all" button.
- Wrap: lines wrap by default (`whitespace-pre-wrap`, `overflow-wrap: anywhere`, so words break only when a single word is wider than the panel). A wrapped continuation line keeps the line's own indent (up to 24 columns) through a negative `text-indent` plus matching left padding, and the number sits on the first visual line. The wrap button overrides the default; `useCodeWrap()` stores the choice in `localStorage["anvil.code.wrap"]` and every open window follows it. With wrap off the panel scrolls sideways and fades out over its last 32 px, only while more text lies to the right (`.code-scroll[data-fade]`).
- Syntax colours are the `syn-*` tokens above, set per theme in `src/styles.css` and applied by the `.syn-<kind>` classes. Each must reach 4.5:1 on `bg`, `surface`, the code panel and both diff row fills (`src/shell/contrast.test.ts` checks them). Purple keeps keywords in the accent family and every other hue muted. Mono has no hue: kinds differ by brightness tier, by weight (keywords and tags at 600) and by italics (comments, variables, meta). Diff rows in mono differ by brightness too: an added row is the brightest text on a lighter fill, a removed row dimmer text on a darker fill, and the `+` and `-` markers carry the meaning.
- Live: while `live`, the window follows the bottom unless the user scrolled up, shows a block caret and renders at most once per animation frame. Text appended since the last render blurs in (4 px to 0 with opacity, 180 ms); only the spans of that tail animate, and chunks over 800 characters appear at once. There is no morph.
- Morph: when `code` changes outside live mode (an edit, or a switch between tabs), words in both versions slide to their new place, removed words blur out where they were and new words blur in (400 ms, `--ease-out`). It is skipped under reduced motion and above 300 lines; the live blur-in is skipped under reduced motion too.
- Tool windows (`src/chat/tools/`): each tool picks its views. Write: Content / Diff / Raw. Edit: Diff / File / Raw, where File loads the current file and dims every line except the changed ones. Read, bash, eval and search: Content / Raw. Bash titles name the shell and folder ("PowerShell · Temp"), and the command shows only in the body. Two or more changes to one path in a chat become history tabs on each of those windows (`history.ts`).
- Adding a syntax kind means a token in both themes, a `.syn-<kind>` rule, and a row here, together.

## Components

Components read tokens through `src/styles.css`.

## Do's and Don'ts

- Do add a new color to `src/styles.css` and to this file together.
- Do not write a hex value in a component when a token exists.
