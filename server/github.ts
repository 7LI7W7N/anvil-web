import { join } from "node:path";
// `gh`-backed GitHub data. The token never leaves gh: we only read its stdout.
const TTL = 10 * 60_000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();

async function gql<T>(query: string, vars: Record<string, string> = {}): Promise<T> {
  const gh = Bun.which("gh");
  if (!gh) throw new Error("gh CLI not found on PATH");
  const args = [gh, "api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) args.push("-f", `${k}=${v}`);
  const p = Bun.spawn(args, { stdout: "pipe", stderr: "pipe", stdin: "ignore", windowsHide: true, timeout: 30_000 });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error((err || out).trim() || `gh exited ${code}`);
  const body = JSON.parse(out) as { data?: T; errors?: { message: string }[] };
  if (!body.data) throw new Error(body.errors?.map((e) => e.message).join("; ") || "empty GraphQL response");
  return body.data;
}

const PROFILE = `{ viewer { login name avatarUrl bio createdAt url
  followers { totalCount } following { totalCount }
  pub: repositories(ownerAffiliations: OWNER, privacy: PUBLIC) { totalCount }
  priv: repositories(ownerAffiliations: OWNER, privacy: PRIVATE) { totalCount } } }`;

export interface GhProfile {
  login: string; name: string | null; avatarUrl: string; bio: string | null; url: string;
  followers: number; following: number; publicRepos: number; privateRepos: number; created: string;
}

async function profile(): Promise<GhProfile> {
  const { viewer: v } = await gql<{
    viewer: {
      login: string; name: string | null; avatarUrl: string; bio: string | null; url: string; createdAt: string;
      followers: { totalCount: number }; following: { totalCount: number };
      pub: { totalCount: number }; priv: { totalCount: number };
    };
  }>(PROFILE);
  return {
    login: v.login, name: v.name, avatarUrl: v.avatarUrl, bio: v.bio, url: v.url,
    followers: v.followers.totalCount, following: v.following.totalCount,
    publicRepos: v.pub.totalCount, privateRepos: v.priv.totalCount, created: v.createdAt,
  };
}

const CAL = `query($from: DateTime, $to: DateTime) { viewer { contributionsCollection(from: $from, to: $to) {
  contributionYears
  contributionCalendar { totalContributions weeks { contributionDays { date contributionCount color contributionLevel } } } } } }`;

async function contributions(year: number | undefined) {
  const vars: Record<string, string> = year ? { from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` } : {};
  const { viewer } = await gql<{
    viewer: { contributionsCollection: { contributionYears: number[]; contributionCalendar: {
      totalContributions: number;
      weeks: { contributionDays: { date: string; contributionCount: number; color: string; contributionLevel: string }[] }[];
    } } };
  }>(CAL, vars);
  const c = viewer.contributionsCollection;
  const LV = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];
  return {
    year: year ?? null,
    years: c.contributionYears,
    total: c.contributionCalendar.totalContributions,
    weeks: c.contributionCalendar.weeks.map((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, color: d.color, level: LV.indexOf(d.contributionLevel) })),
    ),
  };
}

const REPOS = `query($after: String) { viewer { repositories(first: 100, after: $after, ownerAffiliations: OWNER, orderBy: {field: PUSHED_AT, direction: DESC}) {
  pageInfo { hasNextPage endCursor }
  nodes { name nameWithOwner isPrivate isFork description url stargazerCount pushedAt
    primaryLanguage { name color }
    languages(first: 15, orderBy: {field: SIZE, direction: DESC}) { edges { size node { name color } } } } } } }`;

interface RepoNode {
  name: string; nameWithOwner: string; isPrivate: boolean; isFork: boolean; description: string | null; url: string;
  stargazerCount: number; pushedAt: string | null; primaryLanguage: { name: string; color: string | null } | null;
  languages: { edges: { size: number; node: { name: string; color: string | null } }[] };
}

async function allRepos(): Promise<RepoNode[]> {
  const out: RepoNode[] = [];
  let after = "";
  for (let i = 0; i < 20; i++) { // ponytail: 2000-repo ceiling
    const { viewer } = await gql<{ viewer: { repositories: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: RepoNode[] } } }>(
      REPOS, after ? { after } : {},
    );
    out.push(...viewer.repositories.nodes);
    if (!viewer.repositories.pageInfo.hasNextPage) break;
    after = viewer.repositories.pageInfo.endCursor;
  }
  return out;
}

const reposCached = (refresh: boolean) => cached("repos:all", refresh, allRepos);

function cached<T>(key: string, refresh: boolean, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  // Refresh bursts (page-wide Refresh button) within 5 s share one load.
  if (hit && Date.now() - hit.at < (refresh ? 5000 : TTL)) return hit.value as Promise<T>;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.get(key)?.value === value && cache.delete(key));
  return value;
}

// Bun.serve's HTML bundler inlines dynamic imports, so three.js would ride in the main bundle. Build the Lanyard
// chunk (Lanyard + three) separately on first use; react comes from window globals set by src/github/ProfileCard.tsx.
let lanyard: Promise<string> | undefined;
async function buildLanyard(): Promise<string> {
  const r = await Bun.build({
    entrypoints: [join(import.meta.dir, "../src/components/reactbits/Lanyard/Lanyard.tsx")],
    target: "browser",
    format: "esm",
    minify: true,
    jsx: { runtime: "automatic", importSource: "react", development: false },
    plugins: [
      {
        name: "react-globals",
        setup(b) {
          b.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, (a) => ({ path: a.path, namespace: "rg" }));
          b.onLoad({ filter: /.*/, namespace: "rg" }, (a) => ({
            loader: "js",
            contents:
              a.path === "react"
                ? "export const { useEffect, useRef } = window.__anvilReact;"
                : "export const { jsx, jsxs, Fragment } = window.__anvilJsx;",
          }));
        },
      },
    ],
  });
  const out = r.outputs[0];
  if (!r.success || !out) throw new Error(`Lanyard bundle failed: ${r.logs.map(String).join("; ")}`);
  return out.text();
}

export async function githubRoute(req: Request, url: URL): Promise<Response | undefined> {
  const p = url.pathname;
  if (!p.startsWith("/api/github/")) return undefined;
  if (req.method !== "GET") return new Response("method not allowed", { status: 405 });
  const refresh = url.searchParams.get("refresh") === "1";
  try {
    switch (p) {
      case "/api/github/lanyard.js":
        return new Response(await (lanyard ??= buildLanyard().catch((e: unknown) => ((lanyard = undefined), Promise.reject(e)))), {
          headers: { "content-type": "text/javascript", "cache-control": "no-cache" },
        });
      case "/api/github/profile":
        return Response.json(await cached("profile", refresh, profile));
      case "/api/github/contributions": {
        const y = url.searchParams.get("year");
        const year = y ? Number(y) : undefined;
        if (year !== undefined && !(Number.isInteger(year) && year >= 2008 && year <= 2100)) return new Response("bad year", { status: 400 });
        return Response.json(await cached(`cal:${year ?? ""}`, refresh, () => contributions(year)));
      }
      case "/api/github/languages":
      case "/api/github/repos": {
        const all = await reposCached(refresh);
        if (p.endsWith("repos")) {
          return Response.json(
            all.slice(0, 30).map((r) => ({
              name: r.name, fullName: r.nameWithOwner, private: r.isPrivate, fork: r.isFork, description: r.description,
              primaryLanguage: r.primaryLanguage, stars: r.stargazerCount, pushedAt: r.pushedAt, url: r.url,
            })),
          );
        }
        const bytes = new Map<string, { bytes: number; color: string | null }>();
        for (const r of all) {
          if (r.isFork) continue;
          for (const e of r.languages.edges) {
            const cur = bytes.get(e.node.name) ?? { bytes: 0, color: e.node.color };
            cur.bytes += e.size;
            bytes.set(e.node.name, cur);
          }
        }
        const sorted = [...bytes].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.bytes - a.bytes);
        const total = sorted.reduce((s, l) => s + l.bytes, 0) || 1;
        const top = sorted.slice(0, 12);
        const rest = sorted.slice(12).reduce((s, l) => s + l.bytes, 0);
        const rows = top.map((l) => ({ ...l, percent: (l.bytes / total) * 100 }));
        if (rest) rows.push({ name: "Other", bytes: rest, color: null, percent: (rest / total) * 100 });
        return Response.json({ totalBytes: total, repoCount: all.length, languages: rows });
      }
      default:
        return new Response("not found", { status: 404 });
    }
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 502 });
  }
}
