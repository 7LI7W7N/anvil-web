// Skills page: lists the skills omp loads from `skills.customDirectories`, and flips omp's own switches
// (`skills.ignoredSkills` = off, `skills.includeSkills` = allowlist, `skills.manualSkills` = hidden from the catalog, still usable as /skill:<name>).
// Anvil never touches customDirectories or any other key. User groups live in an Anvil-only sidecar, ~/.omp/agent/anvil-web/skills.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isRec, readJson } from "../src/lib/util";
import type { Skill, SkillsState } from "../src/skills/types";
import { omp } from "./cli";
import { writeAtomic } from "./files";
import { HttpError } from "./folders";
import { HOME } from "./scan";

export const RESTART_NOTE = "Changes apply to new sessions. Chats that are already running keep the skills they started with.";
const CACHE_MS = 60_000;
const MAX_GROUP = 40;

// ───────────────────────────── frontmatter ─────────────────────────────

const KEY = /^([A-Za-z0-9_.-]+)\s*:(?:\s+(.*)|\s*)$/;
const indentOf = (l: string) => l.length - l.trimStart().length;

/** Text between the quotes of a (possibly multi-line) YAML quoted scalar. Line breaks fold to one space. */
function unquote(text: string): string {
  const q = text[0];
  let out = "";
  for (let i = 1; i < text.length; i++) {
    const c = text[i] ?? "";
    if (c === q) {
      if (q === "'" && text[i + 1] === "'") {
        out += "'";
        i++;
        continue;
      }
      return out;
    }
    if (c === "\\" && q === '"') {
      const n = text[++i] ?? "";
      if (n === "u") {
        out += String.fromCharCode(Number.parseInt(text.slice(i + 1, i + 5), 16) || 63);
        i += 4;
      } else if (n === "\n") {
        while (text[i + 1] === " " || text[i + 1] === "\t") i++;
      } else out += n === "n" ? "\n" : n === "t" ? "\t" : n;
      continue;
    }
    if (c === "\n") {
      out = out.trimEnd();
      let blank = 0;
      while (/[ \t\n]/.test(text[i + 1] ?? "x")) if (text[++i] === "\n") blank++;
      out += blank ? "\n".repeat(blank) : " ";
      continue;
    }
    out += c;
  }
  return out; // unterminated: keep what there is
}

function scalar(first: string, cont: string[]): string {
  const block = /^([>|])[+-]?\d*\s*(?:#.*)?$/.exec(first);
  if (block) {
    const body = cont.filter((l) => l.trim());
    const min = Math.min(...body.map(indentOf));
    const lines = cont.map((l) => l.slice(Math.min(min, indentOf(l))).trimEnd());
    if (block[1] === "|") return lines.join("\n").trim();
    return lines
      .join("\n")
      .split(/\n\s*\n/)
      .map((para) => para.split("\n").join(" ").trim())
      .join("\n")
      .trim();
  }
  if (first.startsWith('"') || first.startsWith("'")) return unquote([first, ...cont.map((l) => l.trim())].join("\n")).trim();
  return [first, ...cont.map((l) => l.trim()).filter(Boolean)].join(" ").replace(/\s+#.*$/, "").trim();
}

/** Top-level `key: value` pairs of a SKILL.md frontmatter (plain, quoted and block scalars, multi-line) plus the text after it. */
export function parseFrontmatter(raw: string): { data: Record<string, string>; body: string } {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!/^---[ \t]*\n/.test(text)) return { data: {}, body: text };
  const lines = text.split("\n");
  let end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(l));
  if (end < 0) return { data: {}, body: text };
  const data: Record<string, string> = {};
  let i = 1;
  while (i < end) {
    const m = KEY.exec(lines[i] ?? "");
    i++;
    if (!m) continue;
    const cont: string[] = [];
    while (i < end && ((lines[i] ?? "").trim() === "" || /^\s/.test(lines[i] ?? ""))) cont.push(lines[i++] ?? "");
    while (cont.length && !(cont.at(-1) ?? "").trim()) cont.pop();
    data[m[1] ?? ""] = scalar((m[2] ?? "").trim(), cont);
  }
  end++;
  return { data, body: lines.slice(end).join("\n").replace(/^\n+/, "") };
}

// ───────────────────────────── omp config ─────────────────────────────

export type Cfg = {
  get(key: string): Promise<string[]>;
  set(key: string, value: string[]): Promise<void>;
};

/** `omp config get|set <key> --json` through any runner of omp arguments (omp() in production, a fake in tests). */
export function cfgVia(run: (args: string[]) => Promise<string>): Cfg {
  return {
    async get(key) {
      const raw: unknown = JSON.parse(await run(["config", "get", key, "--json"]));
      const v = isRec(raw) ? raw.value : undefined;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    },
    async set(key, value) {
      await run(["config", "set", key, JSON.stringify(value), "--json"]);
    },
  };
}
const defaultCfg = cfgVia(omp);

const expand = (d: string) => (d === "~" ? HOME : d.startsWith("~/") || d.startsWith("~\\") ? join(HOME, d.slice(2)) : d);

/** Exact name or glob (`web-*`). */
export const matches = (pattern: string, name: string): boolean => pattern === name || (/[*?[{]/.test(pattern) && new Bun.Glob(pattern).match(name));
const hit = (list: string[], name: string) => list.find((p) => matches(p, name));

// ───────────────────────────── catalog ─────────────────────────────

type Found = { name: string; description: string; path: string; dir: string };
type Catalog = { found: Found[]; dirs: string[]; ignored: string[]; include: string[]; manual: string[] };

const slash = (p: string) => p.replaceAll("\\", "/");

/** Every `<dir>/<skill>/SKILL.md` under the configured directories. A name seen twice keeps its first directory. */
export function scanSkills(dirs: string[]): Found[] {
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    let names: string[];
    try {
      names = readdirSync(dir).sort((a, b) => a.localeCompare(b));
    } catch {
      continue; // missing directory: omp skips it too
    }
    for (const entry of names) {
      const path = join(dir, entry, "SKILL.md");
      try {
        if (!statSync(path).isFile()) continue;
        const { data } = parseFrontmatter(readFileSync(path, "utf8"));
        const name = data.name?.trim() || entry;
        if (seen.has(name)) continue;
        seen.add(name);
        out.push({ name, description: data.description ?? "", path: slash(path), dir: slash(dir) });
      } catch {
        // no SKILL.md or unreadable: not a skill
      }
    }
  }
  return out;
}

async function readCatalog(cfg: Cfg): Promise<Catalog> {
  const [dirs, ignored, include, manual] = await Promise.all([
    cfg.get("skills.customDirectories").then((l) => l.map(expand)),
    cfg.get("skills.ignoredSkills"),
    cfg.get("skills.includeSkills"),
    cfg.get("skills.manualSkills"),
  ]);
  return { found: scanSkills(dirs), dirs, ignored, include, manual };
}

let cache: { at: number; cfg: Cfg; cat: Catalog } | undefined;
const invalidate = () => (cache = undefined);

async function catalog(cfg: Cfg): Promise<Catalog> {
  if (cache && cache.cfg === cfg && Date.now() - cache.at < CACHE_MS) return cache.cat;
  const cat = await readCatalog(cfg);
  cache = { at: Date.now(), cfg, cat };
  return cat;
}

export const isEnabled = (c: Pick<Catalog, "ignored" | "include">, name: string): boolean => !hit(c.ignored, name) && (c.include.length === 0 || !!hit(c.include, name));

// ───────────────────────────── groups sidecar ─────────────────────────────

const groupsFile = () => process.env.ANVIL_SKILLS_FILE || join(HOME, ".omp", "agent", "anvil-web", "skills.json");

function loadGroups(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(readFileSync(groupsFile(), "utf8"));
    const g = isRec(v) && isRec(v.groups) ? v.groups : {};
    return Object.fromEntries(Object.entries(g).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
  } catch {
    return {}; // none yet, or unreadable
  }
}

function saveGroups(groups: Record<string, string>): void {
  const file = groupsFile();
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
  writeAtomic(file, JSON.stringify({ version: 1, groups }, null, 2));
}

export function cleanGroup(v: unknown): string | null {
  if (v === null) return null;
  const g = typeof v === "string" ? v.trim() : "";
  if (g.length < 1 || g.length > MAX_GROUP || /[\u0000-\u001f\u007f]/.test(g)) throw new HttpError(400, `group must be null or 1..${MAX_GROUP} characters, no control characters`);
  return g;
}

// ───────────────────────────── public state ─────────────────────────────

function toState(c: Catalog): SkillsState {
  const groups = loadGroups();
  const skills: Skill[] = c.found.map((f) => ({
    name: f.name,
    description: f.description,
    enabled: isEnabled(c, f.name),
    manual: !!hit(c.manual, f.name),
    path: f.path,
    dir: f.dir,
    group: groups[f.name] ?? null,
  }));
  const names = [...new Set(skills.flatMap((s) => (s.group ? [s.group] : [])))].sort((a, b) => a.localeCompare(b));
  return { skills, groups: names, restartNote: RESTART_NOTE };
}

export async function skillsState(cfg: Cfg = defaultCfg): Promise<SkillsState> {
  return toState(await catalog(cfg));
}

/** `path` resolved lexically; true only when it is a descendant of one of `dirs`. Rejects `..` escapes and sibling-prefix directories. */
export function insideDirs(path: string, dirs: string[]): boolean {
  const abs = resolve(path);
  return dirs.some((d) => {
    const rel = relative(resolve(d), abs);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  });
}

/** SKILL.md text without its frontmatter. 404 for an unknown skill, 403 for a file outside the configured directories. */
export async function skillDoc(name: string, cfg: Cfg = defaultCfg): Promise<string> {
  const c = await catalog(cfg);
  const f = c.found.find((s) => s.name === name);
  if (!f) throw new HttpError(404, "unknown skill");
  if (basename(f.path) !== "SKILL.md" || !insideDirs(f.path, c.dirs)) throw new HttpError(403, "skill file is outside the configured skills directories");
  return parseFrontmatter(readFileSync(f.path, "utf8")).body;
}

// ───────────────────────────── writes ─────────────────────────────

let lock: Promise<unknown> = Promise.resolve();
/** Serialised: two PUTs cannot interleave their read-modify-write of one config key. */
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const p = lock.then(fn, fn);
  lock = p.catch(() => undefined);
  return p;
}

async function known(cfg: Cfg, name: string): Promise<Catalog> {
  const c = await readCatalog(cfg);
  if (!c.found.some((s) => s.name === name)) throw new HttpError(404, "unknown skill");
  return c;
}

const without = (list: string[], name: string) => list.filter((x) => x !== name);
const added = (list: string[], name: string) => (list.includes(name) ? list : [...list, name]);

/** Off = name in ignoredSkills. On = drop that exact entry, and join a non-empty includeSkills allowlist. Glob entries are never edited: 409. */
export function setEnabled(name: string, enabled: boolean, cfg: Cfg = defaultCfg): Promise<SkillsState> {
  return locked(async () => {
    try {
      const c = await known(cfg, name);
      if (enabled) {
        const glob = c.ignored.find((p) => p !== name && matches(p, name));
        if (glob) throw new HttpError(409, `Switched off by the pattern "${glob}" in skills.ignoredSkills. Edit it with omp config.`);
        if (c.ignored.includes(name)) await cfg.set("skills.ignoredSkills", without(c.ignored, name));
        if (c.include.length && !hit(c.include, name)) await cfg.set("skills.includeSkills", added(c.include, name));
      } else if (!c.ignored.includes(name)) {
        await cfg.set("skills.ignoredSkills", added(c.ignored, name));
      }
    } finally {
      invalidate();
    }
    return skillsState(cfg);
  });
}

/** Manual = name in manualSkills (hidden from the catalog, still `/skill:<name>`). */
export function setMode(name: string, mode: "auto" | "manual", cfg: Cfg = defaultCfg): Promise<SkillsState> {
  return locked(async () => {
    try {
      const c = await known(cfg, name);
      if (mode === "manual") {
        if (!c.manual.includes(name)) await cfg.set("skills.manualSkills", added(c.manual, name));
      } else {
        const glob = c.manual.find((p) => p !== name && matches(p, name));
        if (glob) throw new HttpError(409, `Manual by the pattern "${glob}" in skills.manualSkills. Edit it with omp config.`);
        if (c.manual.includes(name)) await cfg.set("skills.manualSkills", without(c.manual, name));
      }
    } finally {
      invalidate();
    }
    return skillsState(cfg);
  });
}

export function setGroup(name: string, group: string | null, cfg: Cfg = defaultCfg): Promise<SkillsState> {
  return locked(async () => {
    await known(cfg, name);
    const groups = loadGroups();
    if (group === null) delete groups[name];
    else groups[name] = group;
    saveGroups(groups);
    invalidate();
    return skillsState(cfg);
  });
}

// ───────────────────────────── routes ─────────────────────────────

const PATH = /^\/api\/skills\/([^/]+)(?:\/(doc|mode|group))?$/;

export async function skillsRoute(req: Request, url: URL): Promise<Response | undefined> {
  const p = url.pathname;
  if (p !== "/api/skills" && !p.startsWith("/api/skills/")) return undefined;
  try {
    if (p === "/api/skills") return req.method === "GET" ? Response.json(await skillsState()) : new Response("method not allowed", { status: 405 });
    const m = PATH.exec(p);
    if (!m) return new Response("not found", { status: 404 });
    const name = decodeURIComponent(m[1] ?? "");
    const what = m[2];
    if (what === "doc") {
      if (req.method !== "GET") return new Response("method not allowed", { status: 405 });
      return new Response(await skillDoc(name), { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (req.method !== "PUT") return new Response("method not allowed", { status: 405 });
    const body = await readJson(req);
    if (what === "mode") {
      if (body.mode !== "auto" && body.mode !== "manual") throw new HttpError(400, "mode must be auto or manual");
      return Response.json(await setMode(name, body.mode));
    }
    if (what === "group") return Response.json(await setGroup(name, cleanGroup(body.group)));
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled must be a boolean");
    return Response.json(await setEnabled(name, body.enabled));
  } catch (e) {
    if (e instanceof URIError) return new Response("bad skill name", { status: 400 });
    return new Response(e instanceof Error ? e.message : String(e), { status: e instanceof HttpError ? e.status : 500 });
  }
}
