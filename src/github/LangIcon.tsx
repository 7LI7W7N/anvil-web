import { Code } from "lucide-react";
import {
  siAstro, siC, siClojure, siCmake, siCoffeescript, siCplusplus, siCrystal, siCss, siDart, siDocker, siDotnet, siElixir,
  siErlang, siGnubash, siGo, siHaskell, siHcl, siHtml5, siJavascript, siJson, siJulia, siJupyter, siKotlin, siLatex,
  siLua, siMarkdown, siNim, siOcaml, siPerl, siPhp, siPython, siR, siRuby, siRust, siSass, siScala, siSvelte, siSwift,
  siTerraform, siTypescript, siVim, siVuedotjs, siWebassembly, siYaml, siZig,
  type SimpleIcon,
} from "simple-icons";
import { usePalette, type Palette } from "../shell/colors";

const ICONS: Record<string, SimpleIcon> = {
  Astro: siAstro, C: siC, "C#": siDotnet, "C++": siCplusplus, Clojure: siClojure, CMake: siCmake, CoffeeScript: siCoffeescript,
  Crystal: siCrystal, CSS: siCss, Dart: siDart, Dockerfile: siDocker, Elixir: siElixir, Erlang: siErlang, Go: siGo,
  Haskell: siHaskell, HCL: siHcl, HTML: siHtml5, JavaScript: siJavascript, JSON: siJson, Julia: siJulia,
  "Jupyter Notebook": siJupyter, Kotlin: siKotlin, TeX: siLatex, Lua: siLua, Markdown: siMarkdown, Nim: siNim, OCaml: siOcaml,
  Perl: siPerl, PHP: siPhp, Python: siPython, R: siR, Ruby: siRuby, Rust: siRust, Sass: siSass, SCSS: siSass, Scala: siScala,
  Shell: siGnubash, Svelte: siSvelte, Swift: siSwift, TypeScript: siTypescript, "Vim Script": siVim, "Vim script": siVim,
  Vue: siVuedotjs, WebAssembly: siWebassembly, YAML: siYaml, Zig: siZig, Terraform: siTerraform,
  Batchfile: siGnubash, // ponytail: no cmd icon in simple-icons; bash glyph is the closest shell mark
};

export const iconPath = (name: string) => ICONS[name]?.path;

/** File extension to a language name in ICONS (GitHub's linguist names). */
const EXT_LANG: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  py: "Python", pyi: "Python", ipynb: "Jupyter Notebook", rs: "Rust", go: "Go", rb: "Ruby", php: "PHP",
  c: "C", h: "C", cpp: "C++", cc: "C++", cxx: "C++", hpp: "C++", hh: "C++", cs: "C#",
  kt: "Kotlin", kts: "Kotlin", swift: "Swift", dart: "Dart", lua: "Lua", scala: "Scala", hs: "Haskell",
  ex: "Elixir", exs: "Elixir", erl: "Erlang", jl: "Julia", tex: "TeX", nim: "Nim", ml: "OCaml", pl: "Perl", r: "R",
  clj: "Clojure", coffee: "CoffeeScript", cr: "Crystal", zig: "Zig", wasm: "WebAssembly", vim: "Vim Script",
  sh: "Shell", bash: "Shell", zsh: "Shell", ps1: "Shell", bat: "Batchfile", cmd: "Batchfile",
  css: "CSS", scss: "SCSS", sass: "Sass", html: "HTML", htm: "HTML", vue: "Vue", svelte: "Svelte", astro: "Astro",
  json: "JSON", jsonc: "JSON", jsonl: "JSON", yml: "YAML", yaml: "YAML", md: "Markdown", mdx: "Markdown", markdown: "Markdown",
  tf: "Terraform", hcl: "HCL",
};

/** Language of a file name, when ICONS has a mark for it. */
export function langOfFile(name: string): string | undefined {
  if (/^dockerfile$/i.test(name)) return "Dockerfile";
  if (/^cmakelists\.txt$/i.test(name)) return "CMake";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? EXT_LANG[name.slice(dot + 1).toLowerCase()] : undefined;
}

/** Language color, lifted when too dark to read on the site background; one neutral color in the mono theme. */
export function langColor(name: string, color: string | null | undefined, pal: Palette): string {
  if (pal.gray) return pal.soft;
  const hex = color ?? (ICONS[name] ? `#${ICONS[name].hex}` : "");
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m?.[1]) return pal.soft;
  const n = parseInt(m[1], 16);
  const lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum < 0.2 ? pal.soft : hex;
}

export function LangIcon({ name, color, size = 16 }: { name: string; color?: string | null; size?: number | string }) {
  const p = iconPath(name);
  const c = langColor(name, color, usePalette());
  if (!p) return <Code aria-hidden size={size} color={c} className="shrink-0" />;
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} fill={c} className="shrink-0">
      <path d={p} />
    </svg>
  );
}
