import { useEffect, useRef } from "react";

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: "Global",
    rows: [
      [["Ctrl", "K"], "Command palette (Cmd+K on macOS)"],
      [["/"], "Search sessions in the library"],
      [["?"], "This sheet"],
      [["Esc"], "Close palette, menu, drawer or dialog"],
    ],
  },
  {
    title: "Command palette",
    rows: [
      [["↑", "↓"], "Move selection"],
      [["Enter"], "Run / open session"],
      [["Ctrl", "Enter"], "Show session in the library instead"],
    ],
  },
  {
    title: "Composer",
    rows: [
      [["Enter"], "Send (steers a running agent)"],
      [["Alt", "Enter"], "Queue as follow-up after this turn"],
      [["Shift", "Enter"], "New line"],
      [["↑", "↓", "Tab"], "Pick from @ / slash completion lists"],
    ],
  },
  {
    title: "Library",
    rows: [
      [["/"], "Focus the search box"],
      [["↓"], "Search box to first row; then ↑ ↓ between rows"],
      [["Enter"], "Open focused session"],
      [["F2"], "Rename focused session"],
      [["P"], "Pin / unpin focused session"],
      [["Shift", "F10"], "Context menu (also Menu key or right-click)"],
      [["Esc"], "Clear search, then leave the box"],
    ],
  },
  {
    title: "Drag and drop",
    rows: [
      [["Drag"], "Session onto a folder in the tree or library: move it"],
      [["Drag"], "Session within a pinned or folder list: reorder"],
    ],
  },
];

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const prev = useRef(document.activeElement); // render-time: StrictMode re-runs effects after showModal moved focus
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
    return () => (prev.current instanceof HTMLElement ? prev.current.focus() : undefined);
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="shortcuts-title"
      onCancel={e => (e.preventDefault(), onClose())}
      onClick={e => e.target === ref.current && onClose()}
      className="glass m-auto max-h-[85dvh] w-[min(34rem,calc(100vw-1.5rem))] overflow-hidden border border-line bg-surface p-0 text-fg backdrop:bg-black/60 backdrop:backdrop-blur-sm max-sm:m-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none"
    >
      <div className="flex max-h-[85dvh] flex-col max-sm:h-dvh max-sm:max-h-none">
        <div className="flex shrink-0 items-center border-b border-line px-4 py-3">
          <h2 id="shortcuts-title" className="t-section">
            Keyboard shortcuts
          </h2>
          <button type="button" autoFocus onClick={onClose} className="ghost cursor-target ml-auto h-8 px-3 text-sm">
            Close
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {GROUPS.map(g => (
            <section key={g.title} className="mb-4 last:mb-0">
              <h3 className="eyebrow mb-1">{g.title}</h3>
              <dl>
                {g.rows.map(([keys, what], i) => (
                  <div key={i} className="t-body flex items-start gap-3 border-b border-line py-1.5 last:border-0">
                    <dt className="flex w-36 shrink-0 flex-wrap gap-1">
                      {keys.map((k, j) => (
                        <kbd key={j} className="kbd">
                          {k}
                        </kbd>
                      ))}
                    </dt>
                    <dd className="min-w-0 flex-1">{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
