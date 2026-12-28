// Skills page: what GET /api/skills returns (server/skills.ts).

/** `enabled`: not in omp's ignoredSkills (and in includeSkills when that allowlist is set). `manual`: hidden from the catalog, still usable as /skill:<name>.
 *  `path`: the SKILL.md file, `dir`: the configured skills directory it came from. `group`: Anvil-only label. */
export type Skill = { name: string; description: string; enabled: boolean; manual: boolean; path: string; dir: string; group: string | null };

export type SkillsState = { skills: Skill[]; groups: string[]; restartNote: string };
