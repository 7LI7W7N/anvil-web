// Usage: bun scripts/add-reactbits.ts CallChip PromptBar ...
// Pulls the TS + Tailwind variant from the ReactBits registry into src/components/reactbits/.
// ReactBits license: MIT + Commons Clause. Fine for this app; do not redistribute the components as a library.
import { isAbsolute, relative, resolve } from "node:path";
const root = resolve("src/components/reactbits");
const names = Bun.argv.slice(2);
if (!names.length) throw new Error("usage: bun scripts/add-reactbits.ts <PascalName>...");

const deps = new Set<string>();
for (const name of names) {
  const res = await fetch(`https://reactbits.dev/r/${name}-TS-TW.json`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const item = (await res.json()) as { files: { path: string; content: string }[]; dependencies?: string[] };
  for (const f of item.files) {
    const dest = resolve(root, f.path);
    const rel = relative(root, dest);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${name}: path escapes reactbits dir: ${f.path}`);
    await Bun.write(dest, f.content);
  }
  for (const d of item.dependencies ?? []) deps.add(d);
  console.log(`added ${name}`);
}
if (deps.size) await Bun.$`bun add ${[...deps]}`;
