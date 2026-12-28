import { ExternalLink, GitFork, Lock, RefreshCw, Star } from "lucide-react";
import { useRef, useState } from "react";
import { go } from "../lib/nav";
import { usePalette } from "../shell/colors";
import { ago, useGh, type Contributions, type Day, type Languages, type Profile, type Repo } from "./data";
import { Heatmap } from "./Heatmap";
import { LangIcon, langColor } from "./LangIcon";
import { ProfileCard } from "./ProfileCard";

const card = "glass p-4 sm:p-5";
const Err = ({ msg }: { msg: string }) => (
  <p role="alert" className="text-sm text-err">
    {msg}
  </p>
);

function useCalendar(year: number | null) {
  return useGh<Contributions>(year ? `contributions?year=${year}` : "contributions");
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Summary tiles for one calendar: total, best day, streaks, busiest weekday. */
function StatTiles({ weeks }: { weeks: Day[][] }) {
  const days = weeks.flat();
  const total = days.reduce((n, d) => n + d.count, 0);
  const best = days.reduce<Day | undefined>((b, d) => (!b || d.count > b.count ? d : b), undefined);
  let longest = 0;
  let run = 0;
  for (const d of days) {
    run = d.count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // An empty last day (today, still ahead) does not break the current streak.
  let i = days.length - 1;
  if (days[i]?.count === 0) i--;
  let current = 0;
  while (i >= 0 && (days[i]?.count ?? 0) > 0) {
    current++;
    i--;
  }
  const byWeekday = new Array<number>(7).fill(0);
  for (const d of days) byWeekday[new Date(`${d.date}T00:00:00`).getDay()]! += d.count;
  const busiest = byWeekday.indexOf(Math.max(...byWeekday));
  const bestDate = best ? new Date(`${best.date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
  const tiles: { label: string; value: string; note?: string }[] = [
    { label: "Total", value: total.toLocaleString() },
    { label: "Best day", value: (best?.count ?? 0).toLocaleString(), note: best && best.count > 0 ? bestDate : undefined },
    { label: "Current streak", value: String(current), note: current === 1 ? "day" : "days" },
    { label: "Longest streak", value: String(longest), note: longest === 1 ? "day" : "days" },
    { label: "Busiest weekday", value: total > 0 ? (WEEKDAYS[busiest] ?? "").slice(0, 3) : "-", note: total > 0 ? WEEKDAYS[busiest] : undefined },
  ];
  return (
    <dl className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
      {tiles.map((t) => (
        <div key={t.label} className="min-w-0 border border-line bg-bg p-3">
          <dt className="t-meta">{t.label}</dt>
          <dd className="mt-1 flex items-baseline gap-1.5 text-xl font-semibold tabular-nums text-heading">
            {t.value}
            {t.note ? <span className="t-meta truncate font-normal">{t.note}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function GitHubView() {
  const pal = usePalette();
  const [year, setYear] = useState<number | null>(null);
  const profile = useGh<Profile>("profile");
  const cal = useCalendar(year);
  const langs = useGh<Languages>("languages");
  const repos = useGh<Repo[]>("repos");
  const all = [profile, cal, langs, repos];
  const busy = all.some((x) => x.loading);
  const error = all.find((x) => x.error)?.error;
  const yearsRef = useRef<number[]>([]);
  if (cal.data) yearsRef.current = cal.data.years;
  const years = yearsRef.current;
  const refresh = () => all.forEach((x) => x.reload());

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-3 sm:p-6 min-[3000px]:max-w-[2200px]">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow">GitHub</p>
          <h1 className="t-title">{profile.data ? `@${profile.data.login}` : "Profile"}</h1>
        </div>
        <button type="button" className="ghost cursor-target inline-flex items-center gap-2 px-3 py-2 pointer-coarse:h-11" onClick={refresh} disabled={busy} aria-label="Refresh GitHub data">
          <RefreshCw size={14} className={busy ? "animate-spin" : undefined} aria-hidden />
          Refresh
        </button>
      </div>
      {error ? <Err msg={error} /> : null}

      <div className="grid gap-4 min-[1180px]:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <section aria-label="Profile card" className={`${card} min-h-[480px] !p-0`}>
          {profile.data ? <ProfileCard profile={profile.data} langs={langs.data?.languages ?? []} cal={cal.data} /> : <p className="p-5 text-sm text-muted">{profile.loading ? "Loading profile…" : ""}</p>}
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          <section className={card} aria-label="Contributions">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="eyebrow">Contributions</p>
                <p className="text-2xl font-semibold text-fg">
                  {cal.data ? cal.data.total.toLocaleString() : "…"} <span className="t-meta">{year ? `in ${year}` : "in the last year"}</span>
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted">
                Year
                <select className="field cursor-target h-8 py-0 pointer-coarse:h-11" value={year ?? ""} onChange={(e) => setYear(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Last 12 months</option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {cal.data ? (
              <>
                <StatTiles weeks={cal.data.weeks} />
                <Heatmap weeks={cal.data.weeks} fit />
              </>
            ) : (
              <div className="h-28" />
            )}
          </section>

          <section className={card} aria-label="Languages">
            <p className="eyebrow mb-3">Languages</p>
            {langs.data ? (
              <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 min-[3000px]:grid-cols-3">
                {langs.data.languages.map((l) => (
                  <li key={l.name} className="flex items-center gap-2 text-sm">
                    <LangIcon name={l.name} color={l.color} size={18} />
                    <span className="w-28 shrink-0 truncate text-fg sm:w-32">{l.name}</span>
                    <span className="h-1.5 min-w-0 flex-1 bg-bg" aria-hidden>
                      <span className="block h-full" style={{ width: `${Math.max(l.percent, 1)}%`, background: langColor(l.name, l.color, pal) }} />
                    </span>
                    <span className="w-12 shrink-0 text-right t-meta">{l.percent < 0.1 ? "<0.1" : l.percent.toFixed(1)}%</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">{langs.loading ? "Loading…" : ""}</p>
            )}
          </section>
        </div>
      </div>

      <section className={card} aria-label="Recent repositories">
        <p className="eyebrow mb-3">Recent repositories</p>
        {repos.data ? (
          <ul className="min-[3000px]:grid min-[3000px]:grid-cols-2 min-[3000px]:gap-x-10">
            {repos.data.map((r) => (
              <li key={r.fullName} className="flex items-start gap-3 border-b border-line py-2.5">
                <span className="mt-0.5">
                  <LangIcon name={r.primaryLanguage?.name ?? ""} color={r.primaryLanguage?.color} size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <a href={r.url} target="_blank" rel="noreferrer" title={r.name} className="cursor-target t-row truncate hover:text-accent-soft pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center">
                      {r.name}
                    </a>
                    {r.private ? (
                      <span className="badge inline-flex items-center gap-1">
                        <Lock size={10} aria-hidden /> private
                      </span>
                    ) : null}
                    {r.fork ? (
                      <span className="badge inline-flex items-center gap-1">
                        <GitFork size={10} aria-hidden /> fork
                      </span>
                    ) : null}
                  </div>
                  {r.description ? <p className="mt-0.5 text-sm leading-[1.55] text-muted [overflow-wrap:anywhere]">{r.description}</p> : null}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 t-meta sm:flex-row sm:items-center sm:gap-4">
                  {r.stars ? (
                    <span className="inline-flex items-center gap-1">
                      <Star size={12} aria-hidden /> {r.stars}
                    </span>
                  ) : null}
                  <span>{ago(r.pushedAt)}</span>
                  <a href={r.url} target="_blank" rel="noreferrer" aria-label={`Open ${r.name} on GitHub`} className="cursor-target text-muted hover:text-accent-soft pointer-coarse:grid pointer-coarse:size-11 pointer-coarse:place-items-center">
                    <ExternalLink size={14} aria-hidden />
                  </a>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{repos.loading ? "Loading…" : ""}</p>
        )}
      </section>
    </div>
  );
}
