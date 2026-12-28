import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cfgVia, insideDirs, parseFrontmatter, setEnabled, setGroup, setMode, skillDoc, skillsState } from "./skills";

// ───────────────────────────── frontmatter ─────────────────────────────

const fm = (lines: string[]) => parseFrontmatter(`---\n${lines.join("\n")}\n---\n\n# Body\ntext\n`);

test("frontmatter: plain, quoted and block scalars", () => {
  expect(fm(["name: ship", "description: Verify, commit: then push. Use for \"ship it\"."]).data).toEqual({ name: "ship", description: 'Verify, commit: then push. Use for "ship it".' });
  expect(fm(['description: "He said \\"hi\\"\\tand left \\u00e9"']).data.description).toBe('He said "hi"\tand left é');
  expect(fm(["description: 'it''s: fine # not a comment'"]).data.description).toBe("it's: fine # not a comment");
  expect(fm(["description: >", "  first line", "  second line", "", "  next para", "name: x"]).data).toEqual({ description: "first line second line\nnext para", name: "x" });
  expect(fm(["description: |-", "  keep", "    indent", "  lines"]).data.description).toBe("keep\n  indent\nlines");
});

test("frontmatter: multi-line plain and quoted scalars fold to one line", () => {
  expect(fm(["description: Use when the user asks", "  to read a PDF or", "  extract text.", "name: pdf"]).data).toEqual({ description: "Use when the user asks to read a PDF or extract text.", name: "pdf" });
  expect(fm(['description: "Triggers on', '  review and audit"', "name: a"]).data).toEqual({ description: "Triggers on review and audit", name: "a" });
  expect(fm(["name: a # the name"]).data.name).toBe("a");
});

test("frontmatter: BOM, CRLF, body, and files without frontmatter", () => {
  const r = parseFrontmatter("\uFEFF---\r\nname: x\r\ndescription: y\r\n---\r\n\r\n# Title\r\nbody");
  expect(r.data).toEqual({ name: "x", description: "y" });
  expect(r.body).toBe("# Title\nbody");
  expect(parseFrontmatter("# Just markdown\n")).toEqual({ data: {}, body: "# Just markdown\n" });
  expect(parseFrontmatter("---\nname: unterminated\n").data).toEqual({});
});

// ───────────────────────────── fixtures ─────────────────────────────

let root: string;
let skillsDir: string;
const saved = process.env.ANVIL_SKILLS_FILE;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "anvil-skills-"));
  skillsDir = join(root, "skills");
  const skill = (dir: string, text: string) => {
    mkdirSync(join(skillsDir, dir), { recursive: true });
    writeFileSync(join(skillsDir, dir, "SKILL.md"), text);
  };
  skill("alpha", "---\nname: alpha\ndescription: Use for alpha work.\n---\n\n# Alpha\nbody\n");
  skill("beta", '---\nname: beta\ndescription: "Beta: when needed"\n---\nBeta body\n');
  skill("web-debug", "---\ndescription: >\n  Debug the web.\n---\nweb\n"); // name falls back to the folder
  mkdirSync(join(skillsDir, "not-a-skill"));
  mkdirSync(join(root, "skills-evil", "evil"), { recursive: true });
  writeFileSync(join(root, "skills-evil", "evil", "SKILL.md"), "---\nname: evil\n---\nsecret");
  process.env.ANVIL_SKILLS_FILE = join(root, "state", "skills.json");
});

afterAll(() => {
  if (saved === undefined) delete process.env.ANVIL_SKILLS_FILE;
  else process.env.ANVIL_SKILLS_FILE = saved;
  rmSync(root, { recursive: true, force: true });
});

/** Fake `omp config get|set`: a key/value store plus the keys that were written. */
function fakeOmp(initial: Record<string, string[]>) {
  const store: Record<string, string[]> = { "skills.customDirectories": [skillsDir], ...initial };
  const written: string[] = [];
  const run = async (args: string[]): Promise<string> => {
    const [cmd, verb, key = "", value] = args;
    if (cmd !== "config" || !args.includes("--json")) throw new Error(`unexpected omp call: ${args.join(" ")}`);
    if (verb === "get") return JSON.stringify({ key, value: store[key] ?? [], type: "array", description: "" });
    if (verb === "set") {
      store[key] = JSON.parse(value ?? "null");
      written.push(key);
      return "";
    }
    throw new Error(`unexpected omp call: ${args.join(" ")}`);
  };
  return { cfg: cfgVia(run), store, written };
}

test("catalog: reads skills from customDirectories with state from the config lists", async () => {
  const { cfg } = fakeOmp({ "skills.ignoredSkills": ["beta"], "skills.manualSkills": ["alpha"] });
  const s = await skillsState(cfg);
  expect(s.skills.map((x) => x.name)).toEqual(["alpha", "beta", "web-debug"]);
  expect(s.skills.find((x) => x.name === "alpha")).toMatchObject({ description: "Use for alpha work.", enabled: true, manual: true, group: null });
  expect(s.skills.find((x) => x.name === "beta")).toMatchObject({ description: "Beta: when needed", enabled: false, manual: false });
  expect(s.skills.find((x) => x.name === "web-debug")?.description).toBe("Debug the web.");
  expect(s.skills[0]?.dir).toBe(skillsDir.replaceAll("\\", "/"));
  expect(s.restartNote).toContain("new sessions");
});

test("ignoredSkills: off adds the exact name, on removes it, other entries stay", async () => {
  const { cfg, store, written } = fakeOmp({ "skills.ignoredSkills": ["web-*", "gone"], "skills.manualSkills": ["alpha"] });
  const off = await setEnabled("alpha", false, cfg);
  expect(store["skills.ignoredSkills"]).toEqual(["web-*", "gone", "alpha"]);
  expect(off.skills.find((x) => x.name === "alpha")?.enabled).toBe(false);
  expect(off.skills.find((x) => x.name === "web-debug")?.enabled).toBe(false); // glob entry
  await setEnabled("alpha", false, cfg); // already off: no duplicate
  expect(store["skills.ignoredSkills"]).toEqual(["web-*", "gone", "alpha"]);
  const on = await setEnabled("alpha", true, cfg);
  expect(store["skills.ignoredSkills"]).toEqual(["web-*", "gone"]);
  expect(on.skills.find((x) => x.name === "alpha")?.enabled).toBe(true);
  expect(store["skills.manualSkills"]).toEqual(["alpha"]);
  expect(new Set(written)).toEqual(new Set(["skills.ignoredSkills"])); // never customDirectories or others
});

test("ignoredSkills: a glob entry is never rewritten, unknown skills are 404", async () => {
  const { cfg, store } = fakeOmp({ "skills.ignoredSkills": ["web-*"] });
  await expect(setEnabled("web-debug", true, cfg)).rejects.toMatchObject({ status: 409 });
  expect(store["skills.ignoredSkills"]).toEqual(["web-*"]);
  await expect(setEnabled("nope", false, cfg)).rejects.toMatchObject({ status: 404 });
});

test("includeSkills allowlist: switching on joins it, others stay", async () => {
  const { cfg, store } = fakeOmp({ "skills.includeSkills": ["alpha"] });
  expect((await skillsState(cfg)).skills.map((x) => x.enabled)).toEqual([true, false, false]);
  await setEnabled("beta", true, cfg);
  expect(store["skills.includeSkills"]).toEqual(["alpha", "beta"]);
  expect(store["skills.ignoredSkills"]).toBeUndefined();
});

test("manualSkills: manual adds, auto removes, preserving the rest", async () => {
  const { cfg, store, written } = fakeOmp({ "skills.manualSkills": ["hook", "alpha"] });
  await setMode("beta", "manual", cfg);
  expect(store["skills.manualSkills"]).toEqual(["hook", "alpha", "beta"]);
  const s = await setMode("alpha", "auto", cfg);
  expect(store["skills.manualSkills"]).toEqual(["hook", "beta"]);
  expect(s.skills.find((x) => x.name === "alpha")?.manual).toBe(false);
  expect(new Set(written)).toEqual(new Set(["skills.manualSkills"]));
});

test("groups: stored in the sidecar file, null removes", async () => {
  const { cfg, written } = fakeOmp({});
  const a = await setGroup("alpha", "Design", cfg);
  expect(a.skills.find((x) => x.name === "alpha")?.group).toBe("Design");
  expect(a.groups).toEqual(["Design"]);
  expect(await Bun.file(process.env.ANVIL_SKILLS_FILE ?? "").json()).toEqual({ version: 1, groups: { alpha: "Design" } });
  const b = await setGroup("alpha", null, cfg);
  expect(b.groups).toEqual([]);
  expect(written).toEqual([]); // groups never touch omp config
  await expect(setGroup("nope", "x", cfg)).rejects.toMatchObject({ status: 404 });
});

// ───────────────────────────── traversal ─────────────────────────────

test("insideDirs rejects ../ escapes, siblings with a shared prefix, and the directory itself", () => {
  const d = join(root, "skills");
  expect(insideDirs(join(d, "alpha", "SKILL.md"), [d])).toBe(true);
  expect(insideDirs(join(d, "..", "skills-evil", "evil", "SKILL.md"), [d])).toBe(false);
  expect(insideDirs(join(d, "alpha", "..", "..", "x"), [d])).toBe(false);
  expect(insideDirs(join(root, "skills-evil", "evil", "SKILL.md"), [d])).toBe(false);
  expect(insideDirs(d, [d])).toBe(false);
  expect(insideDirs(join(d, "alpha", "SKILL.md"), [])).toBe(false);
});

test("skillDoc returns the body without frontmatter and rejects traversal names", async () => {
  const { cfg } = fakeOmp({});
  expect(await skillDoc("alpha", cfg)).toBe("# Alpha\nbody\n");
  for (const name of ["../skills-evil/evil", "..\\skills-evil\\evil", "alpha/../../skills-evil/evil", "../../etc/passwd", "evil"]) {
    await expect(skillDoc(name, cfg)).rejects.toMatchObject({ status: 404 });
  }
});
