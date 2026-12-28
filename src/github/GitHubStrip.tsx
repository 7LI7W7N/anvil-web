import { go } from "../lib/nav";
import { useGh, type Contributions } from "./data";
import { Heatmap } from "./Heatmap";

/** Compact heatmap card for Home; links to the GitHub page. */
export function GitHubStrip() {
  const cal = useGh<Contributions>("contributions");
  return (
    <section className="glass flex min-h-[120px] flex-col gap-4 p-4 sm:p-5" aria-label="GitHub contributions">
      <div className="flex items-center justify-between gap-3">
        <h2 className="eyebrow m-0 shrink-0">GitHub</h2>
        <div className="flex min-w-0 items-center gap-3">
          {cal.error ? (
            <span className="truncate text-xs text-err" role="alert">
              {cal.error.split("\n")[0]}
            </span>
          ) : (
            <span className="t-meta truncate">{cal.data ? `${cal.data.total.toLocaleString()} contributions` : "Loading…"}</span>
          )}
          <button type="button" className="cursor-target flex items-center justify-center text-xs text-accent-soft hover:text-accent-hover pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => go({ kind: "github" })}>
            Open
          </button>
        </div>
      </div>
      {cal.data ? <Heatmap weeks={cal.data.weeks} fit /> : null}
    </section>
  );
}
