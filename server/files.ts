// Project file list for `@` mentions, and the atomic JSON writer the server's own state files use.
import { readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CAP = 5000;
const SKIP = new Set(["node_modules", ".git", "dist"]);

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Write via temp file + rename. Windows refuses the rename with EPERM/EBUSY for a few ms while an AV scanner or
 *  indexer holds the just-replaced target (measured: 17 of 200 rapid rewrites, cleared within 3 tries), so retry. */
export function writeAtomic(path: string, data: string): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  for (let attempt = 1; ; attempt++) {
    try {
      renameSync(tmp, path);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== "EPERM" && code !== "EBUSY") || attempt >= 20) throw e;
      Bun.sleepSync(10 * attempt);
    }
  }
}

export async function listFiles(cwd: string): Promise<string[]> {
  const git = Bun.spawn(["git", "-c", "core.quotepath=false", "-C", cwd, "ls-files", "--cached", "--others", "--exclude-standard"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 15_000,
  });
  const [out, code] = await Promise.all([new Response(git.stdout).text(), git.exited]);
  if (code === 0) return out.split("\n").filter(Boolean).slice(0, CAP);

  // not a git repo: bounded walk (cheaper than Bun.Glob('**/*'), which cannot prune node_modules)
  const files: string[] = [];
  const walk = (rel: string) => {
    let ents;
    try {
      ents = readdirSync(join(cwd, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (files.length >= CAP) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) walk(r);
      } else if (e.isFile()) files.push(r);
    }
  };
  walk("");
  return files;
}
