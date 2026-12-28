// Small line-oriented syntax highlighter. Each line is tokenised with the state the previous line ended in (open block
// comment, template literal, heredoc, markdown fence ...), so streaming code only re-tokenises its changed tail.
// Rules per language are plain regexes tried in order at each position; tokens are merged when adjacent kinds match.

export type Lang = "ts" | "tsx" | "js" | "json" | "css" | "html" | "python" | "bash" | "powershell" | "markdown" | "yaml" | "toml" | "diff" | "clike" | "text";
export type TokKind = "plain" | "kw" | "str" | "num" | "com" | "fn" | "type" | "var" | "prop" | "tag" | "attr" | "punct" | "op" | "add" | "del" | "meta";
export type Tok = { k: TokKind; v: string };

type Ctx = { line: string; end: number; prev: string };
type KindFn = (v: string, c: Ctx) => TokKind | undefined;
/** [pattern, kind, open]: `open` returns the state to carry past the token (undefined keeps it). A kind fn returning undefined rejects the match. */
type Rule = [RegExp, TokKind | KindFn, ((v: string, c: Ctx) => string | undefined)?];
type Def = {
  rules: Rule[];
  re: RegExp;
  modes?: Record<string, Def>;
  /** Whole-line handler: a string is the new state, null resets it and falls through to the rules. */
  line?: (t: string, st: string, out: Tok[]) => string | null | undefined;
};

const words = (s: string) => new Set(s.split(" "));
const add = (out: Tok[], k: TokKind, v: string) => {
  if (!v) return;
  const l = out[out.length - 1];
  if (l && l.k === k) l.v += v;
  else out.push({ k, v });
};

// ── states ──────────────────────────────────────────────────────────────────────────────────────────────────────
// A state is a string. Names in `modes` select another rule set; "H:", "F:", "Y:" belong to line hooks; anything else is
// the terminator of a multi-line comment or string.
const COMMENT = words("*/ --> #>");
const ESCAPES = words('" ` """ \'\'\'');

function close(t: string, from: number, term: string): number {
  const esc = ESCAPES.has(term);
  for (let i = from; (i = t.indexOf(term, i)) >= 0; i++) {
    let b = 0;
    if (esc) while (t[i - 1 - b] === "\\") b++;
    if (!(b & 1)) return i + term.length;
  }
  return -1;
}
/** Open when the matched text (opener of `n` chars) has no terminator. */
const T = (term: string, n = term.length) => (v: string) => (close(v, n, term) < 0 ? term : undefined);

// ── shared pieces ───────────────────────────────────────────────────────────────────────────────────────────────
const LIT = words("true false null undefined NaN Infinity nil None True False");
const DEF = words("function def fn func fun");
const TI = words("class interface struct enum trait type impl namespace protocol new");
const TYPES = "string number boolean any unknown never void object symbol bigint int uint long short byte char float double bool str usize isize i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 rune";

const ident = (kw: string, types: string, soft = "", vars = ""): KindFn => {
  const K = words(kw), Ty = words(types), S = words(soft), V = words(vars);
  return (v, c) => {
    if (K.has(v)) return "kw";
    if (S.has(v) && /^\s+[\w{*"'`]/.test(c.line.slice(c.end, c.end + 3))) return "kw";
    if (LIT.has(v)) return "num";
    const next = c.line[c.end];
    if (DEF.has(c.prev)) return "fn";
    if (TI.has(c.prev) || Ty.has(v)) return "type";
    if (V.has(v)) return "var";
    if (next === "(" || (next === "!" && /[([{]/.test(c.line[c.end + 1] ?? ""))) return "fn";
    if (c.prev === ".") return "prop";
    if (/^[A-Z]/.test(v)) return v.length > 1 && v === v.toUpperCase() ? "var" : "type";
    return "plain";
  };
};

const WS: Rule = [/\s+/, "plain"];
const NUM: Rule = [/\b(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\w*/, "num"];
const DQ: Rule = [/"(?:[^"\\]|\\.)*\\?(?:"|$)/, "str"];
const SQ: Rule = [/'(?:[^'\\]|\\.)*\\?(?:'|$)/, "str"];
const BLOCK: Rule = [/\/\*[^]*?(?:\*\/|$)/, "com", T("*/", 2)];
const LINE: Rule = [/\/\/.*/, "com"];
const HASH: Rule = [/#.*/, "com"];
const TICK: Rule = [/`(?:[^`\\]|\\.)*\\?(?:`|$)/, "str", T("`")];
const DQ_ML: Rule = [DQ[0], "str", T('"', 1)]; // bash: double quotes may span lines

// ── C family (ts, tsx, js, clike) ───────────────────────────────────────────────────────────────────────────────
const JS_KW = "abstract async await break case catch class const continue debugger declare default delete do else enum export extends finally for function if implements import in instanceof interface keyof let namespace new override private protected public readonly return satisfies static super switch this throw try typeof var void while with yield infer";
const C_KW = "abstract as async await break case catch class const constexpr continue crate default defer delete do else enum extern final finally fn for func go goto if impl import in inline instanceof interface internal let loop match mod move mut namespace new operator override package private protected pub public readonly ref return select self sizeof static struct super switch template this throw trait try typedef typename union unsafe use using var virtual volatile where while yield fun val when object companion data sealed lateinit open guard extension protocol throws inout some echo function foreach elseif require include";

const reOK: KindFn = (_, c) => (!c.prev || /[(,=:[!&|?{};+*%<>~^-]$/.test(c.prev) || /^(?:return|typeof|case|in|of|delete|void|throw|else|do|yield|await)$/.test(c.prev) ? "str" : undefined);
const jsxOK: KindFn = (v, c) => (v[1] !== "/" && /[\w$)\]]$/.test(c.prev) && !/^(?:return|yield|await|case|else|of|in|default)$/.test(c.prev) ? undefined : "tag");

const cfam = (js: boolean, jsx: boolean): Def => {
  const id = js ? ident(JS_KW, TYPES, "type from of as get set") : ident(C_KW, TYPES);
  const rules: Rule[] = [LINE, BLOCK, DQ, TICK];
  if (js) rules.push(SQ);
  else rules.push([/'(?:\\.[^']*|[^'\\])'/, "str"], [/'[A-Za-z_]\w*/, "attr"], [/^\s*#\s*[a-z]+/, "meta"], [/#!?\[[^\]]*\]?/, "meta"], [/\$[A-Za-z_]\w*/, "var"]);
  if (jsx) rules.push([/<\/?[A-Za-z][\w.:-]*/, jsxOK]);
  if (js) rules.push([/\/(?![*/])(?:[^/\\[\n]|\\.|\[(?:[^\]\\]|\\.)*\])+\/[a-z]*/, reOK]);
  rules.push([/@[A-Za-z_][\w.]*/, "meta"], NUM, [/[A-Za-z_$][\w$]*/, id], [/\.\.\.|[-+*/%=<>!&|^~?:]+/, "op"], [/[{}()[\];,.]/, "punct"], WS);
  return rx(rules);
};

// ── shells ──────────────────────────────────────────────────────────────────────────────────────────────────────
const CMD = words(" | || && ; & ( $( ` { then do else elif ! sudo xargs time exec ;; if while until");
const shWord = (kw: string, ps: boolean): KindFn => {
  const K = words(kw);
  return (v, c) => {
    if (K.has(ps ? v.toLowerCase() : v)) return "kw";
    const cmd = CMD.has(c.prev);
    if (cmd && c.line[c.end] === "=" && c.line[c.end + 1] !== "=") return "var";
    if (cmd || (ps && /^[A-Z][a-z]+-[A-Za-z]/.test(v))) return "fn";
    return /^\d+$/.test(v) ? "num" : "plain";
  };
};
const BASH_KW = "if then else elif fi for while until do done case esac in function select return export local readonly declare unset set shift source alias break continue exit trap eval";
const PS_KW = "if elseif else foreach for while do until switch function filter param begin process end return break continue try catch finally throw in class using exit trap";

// ── languages ───────────────────────────────────────────────────────────────────────────────────────────────────
const PYT = "int str float bool list dict set tuple bytes object type complex frozenset";
const YAML_LIT = words("true false null yes no on off True False Null");

const fenceLang = (v: string) => `F:${langOf(/^\s*[`~]+\s*([\w+#.-]*)/.exec(v)?.[1] ?? "")}:`;

const BUILD: Record<Lang, () => Def> = {
  ts: () => cfam(true, false),
  js: () => cfam(true, false),
  tsx: () => cfam(true, true),
  clike: () => cfam(false, false),
  json: () => rx([[/"(?:[^"\\]|\\.)*"(?=\s*:)/, "prop"], DQ, [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "num"], [/\b(?:true|false|null)\b/, "kw"], LINE, BLOCK, [/[{}[\],:]/, "punct"], WS]),
  css: () =>
    rx([
      BLOCK,
      DQ,
      SQ,
      [/@[\w-]+/, "kw"],
      [/--[\w-]+/, "var"],
      [/#[\w-]+/, v => (/^#[\da-fA-F]{3,8}$/.test(v) ? "num" : "tag")],
      [/\.[A-Za-z_-][\w-]*/, "tag"],
      [/[\w-]+(?=\s*:(?:\s|$))/, "prop"],
      [/::?[A-Za-z-][\w-]*/, "attr"],
      [/[\w-]+(?=\()/, "fn"],
      [/(?<![\w-])-?(?:\d+\.?\d*|\.\d+)[a-zA-Z%]*/, "num"],
      [/!\s*important/, "kw"],
      [/-?[A-Za-z_][\w-]*/, "plain"],
      [/[{}()[\];,:]/, "punct"],
      [/[>+~*=|^$&]+/, "op"],
      WS,
    ]),
  html: () => {
    const tag = rx([[/\/?>/, "tag", () => ""], [/"[^"]*(?:"|$)/, "str"], [/'[^']*(?:'|$)/, "str"], [/[\w:@.#[\]()*-]+/, "attr"], [/=/, "op"], WS]);
    return { ...rx([[/<!--[^]*?(?:-->|$)/, "com", T("-->", 4)], [/<![^>]*>?/, "meta"], [/<\/?[A-Za-z][\w:.-]*/, "tag", () => "<"], [/&#?\w+;/, "num"], [/[^<&]+/, "plain"]]), modes: { "<": tag } };
  },
  python: () => {
    const id = ident("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield", PYT, "", "self cls");
    return rx([
      HASH,
      [/(?:[rRbBfFuU]{1,2})?"""[^]*?(?:"""|$)/, "str", T('"""', 3)],
      [/(?:[rRbBfFuU]{1,2})?'''[^]*?(?:'''|$)/, "str", T("'''", 3)],
      [/(?:[rRbBfFuU]{1,2})?"(?:[^"\\]|\\.)*\\?(?:"|$)/, "str"],
      [/(?:[rRbBfFuU]{1,2})?'(?:[^'\\]|\\.)*\\?(?:'|$)/, "str"],
      [/@[A-Za-z_][\w.]*/, "meta"],
      NUM,
      [/[A-Za-z_]\w*/, id],
      [/[-+*/%=<>!&|^~:@]+/, "op"],
      [/[{}()[\];,.]/, "punct"],
      WS,
    ]);
  },
  bash: () => ({
    ...rx([
      [/(?<![\w$])#.*/, "com"],
      DQ_ML,
      [/'[^']*(?:'|$)/, "str", T("'", 1)],
      [/(?<!<)<<(?!<)-?\s*(?:'[\w.-]+'|"[\w.-]+"|\\?[\w.-]+)/, "op", v => `H:${v.replace(/^<<-?\s*\\?['"]?|['"]$/g, "")}`],
      [/\$\(/, "punct"],
      [/\$(?:\{[^}]*\}?|\w+|[@#?$!*-])/, "var"],
      [/(?<![\w-])-{1,2}[A-Za-z][\w-]*/, "attr"],
      [/[\w.\/~@%+:,-]+/, shWord(BASH_KW, false)],
      [/[|&;<>!=]+/, "op"],
      [/[(){}[\]`]/, "punct"],
      WS,
    ]),
    line: (t, st, out) => {
      if (!st.startsWith("H:")) return undefined;
      const end = t.trim() === st.slice(2);
      add(out, end ? "meta" : "str", t);
      return end ? "" : st;
    },
  }),
  powershell: () =>
    rx([
      [/<#[^]*?(?:#>|$)/, "com", T("#>", 2)],
      HASH,
      [/@"[^]*?(?:"@|$)/, "str", T('"@', 2)],
      [/@'[^]*?(?:'@|$)/, "str", T("'@", 2)],
      [/"(?:[^"`]|`.)*`?(?:"|$)/, "str"],
      [/'(?:[^']|'')*(?:'|$)/, "str"],
      [/\$(?:\{[^}]*\}?|[\w:?]+|[$^?])|@\w+/, "var"],
      [/\[[A-Za-z][\w.]*(?:\[\])?\]/, "type"],
      [/(?<![\w-])-[A-Za-z]\w*/, "attr"],
      [/[\w.\/\\~:%+-]+/, shWord(PS_KW, true)],
      [/[|&;<>!=+*/%]+/, "op"],
      [/[(){}[\],]/, "punct"],
      WS,
    ]),
  markdown: () => ({
    ...rx([
      [/^\s*(?:`{3,}|~{3,})[^]*/, "meta", fenceLang],
      [/^#{1,6}\s.*/, "kw"],
      [/^\s*>.*/, "com"],
      [/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/, "punct"],
      [/^\s*(?:[-*+]|\d+[.)])\s/, "punct"],
      [/`[^`]*`?/, "str"],
      [/\*\*[^*]+\*\*|__[^_]+__/, "fn"],
      [/\[[^\]]*\]\([^)]*\)/, "attr"],
      [/\|/, "punct"],
      [/[^`*_[|]+/, "plain"],
    ]),
    line: (t, st, out) => {
      if (!st.startsWith("F:")) return undefined;
      const j = st.indexOf(":", 2);
      const lang = st.slice(2, j) as Lang;
      if (/^\s*(?:`{3,}|~{3,})\s*$/.test(t)) {
        add(out, "meta", t);
        return "";
      }
      return `F:${lang}:${run(lang, t, st.slice(j + 1), out)}`;
    },
  }),
  yaml: () => ({
    ...rx([
      [/(?<!\S)#.*/, "com"],
      [/^(?:---|\.\.\.)/, "meta"],
      [/^\s*(?:-\s+)*-(?=\s|$)/, "punct"],
      [/"(?:[^"\\]|\\.)*"(?=\s*:(?:\s|$))/, "prop"],
      [/'[^']*'(?=\s*:(?:\s|$))/, "prop"],
      DQ,
      [/'(?:[^']|'')*(?:'|$)/, "str"],
      [/[\w$./@-]+(?: [\w$./@-]+)*(?=\s*:(?:\s|$))/, "prop"],
      [/[|>][+-]?\d?(?=\s*(?:#.*)?$)/, "op", (_, c) => `Y:${c.line.search(/\S/)}`],
      [/[&*][\w-]+/, "var"],
      [/!\S*/, "meta"],
      [/(?<![\w.-])-?\d+(?:\.\d+)?(?![\w.-])/, "num"],
      [/[A-Za-z_][\w-]*/, v => (YAML_LIT.has(v) ? "num" : "plain")],
      [/[[\]{},:]/, "punct"],
      WS,
    ]),
    line: (t, st, out) => {
      if (!st) return undefined;
      if (t.trim() && t.search(/\S/) <= +st.slice(2)) return null;
      add(out, "str", t);
      return st;
    },
  }),
  toml: () =>
    rx([
      HASH,
      [/^\s*\[\[?[^\]]*\]?\]?/, "tag"],
      [/"""[^]*?(?:"""|$)/, "str", T('"""', 3)],
      [/'''[^]*?(?:'''|$)/, "str", T("'''", 3)],
      DQ,
      [/'[^']*(?:'|$)/, "str"],
      [/\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?/, "num"],
      [/[+-]?\d[\w.]*/, "num"],
      [/[\w.-]+(?=\s*=)/, "prop"],
      [/[A-Za-z_]\w*/, v => (v === "true" || v === "false" ? "num" : "plain")],
      [/[[\]{},.]/, "punct"],
      [/=/, "op"],
      WS,
    ]),
  diff: () => ({
    rules: [],
    re: /[^]/y,
    line: (t, st, out) => {
      const meta = /^(?:diff |index |new file|deleted file|similarity|rename |old mode|new mode|Binary |\\ )/.test(t);
      if (meta) add(out, "meta", t);
      else if (st !== "b" && /^(?:\+\+\+|---)(?: |$)/.test(t)) add(out, "meta", t);
      else if (t.startsWith("@@")) add(out, "meta", t);
      else add(out, t[0] === "+" ? "add" : t[0] === "-" ? "del" : "plain", t);
      return t.startsWith("@@") ? "b" : meta && !t.startsWith("\\") ? "h" : st;
    },
  }),
  text: () => ({
    rules: [],
    re: /[^]/y,
    line: (t, _, out) => (add(out, "plain", t), ""),
  }),
};

function rx(rules: Rule[]): Def {
  return { rules, re: new RegExp(`${rules.map(r => `(${r[0].source})`).join("|")}|([^])`, "y") };
}

// ── engine ──────────────────────────────────────────────────────────────────────────────────────────────────────
const DEFS: Partial<Record<Lang, Def>> = {};
const def = (l: Lang): Def => (DEFS[l] ??= BUILD[l]());
const ctx: Ctx = { line: "", end: 0, prev: "" };

function run(lang: Lang, text: string, st: string, out: Tok[]): string {
  const d = def(lang);
  if (d.line) {
    const r = d.line(text, st, out);
    if (r != null) return r;
    if (r === null) st = "";
  }
  const n = text.length;
  ctx.line = text;
  ctx.prev = "";
  let i = 0;
  while (i < n) {
    const mode = st ? d.modes?.[st] : undefined;
    if (st && !mode) {
      const e = close(text, i, st);
      const stop = e < 0 ? n : e;
      add(out, COMMENT.has(st) ? "com" : "str", text.slice(i, stop));
      i = stop;
      if (e >= 0) st = "";
      continue;
    }
    const x = mode ?? d;
    x.re.lastIndex = i;
    const m = x.re.exec(text)!;
    let v = m[0];
    let g = 1;
    while (m[g] === undefined) g++;
    const r = x.rules[g - 1];
    let k: TokKind | undefined = "plain";
    ctx.end = i + v.length;
    if (r) k = typeof r[1] === "string" ? r[1] : r[1](v, ctx);
    if (k === undefined) {
      v = v[0]!;
      k = "op";
    } else if (r?.[2]) {
      const s = r[2](v, ctx);
      if (s !== undefined) st = s;
    }
    add(out, k, v);
    i += v.length;
    if (v.charCodeAt(0) > 32) ctx.prev = v;
  }
  return st;
}

export function tokenize(code: string, lang: Lang): Tok[][] {
  const out: Tok[][] = [];
  let st = "";
  for (const text of code.split("\n")) {
    const row: Tok[] = [];
    st = run(lang, text, st, row);
    out.push(row);
  }
  return out;
}

/** Incremental tokenizer: identical leading lines (and trailing lines whose entry state is unchanged) are reused as the same arrays. */
export function highlighter(lang: Lang): { update(code: string): Tok[][] } {
  let code = "";
  let lines: string[] = [""];
  let toks: Tok[][] = [[]];
  let states: string[] = ["", ""]; // states[i] is the state entering line i; the last entry is the state after the final line
  return {
    update(next) {
      if (next === code && toks.length === lines.length) return toks;
      let nl: string[];
      let d: number;
      let s = 0;
      if (next.startsWith(code)) {
        // Appended text: only the previous last line and what follows can change.
        d = lines.length - 1;
        nl = lines.slice(0, d);
        for (const t of next.slice(code.length - lines[d]!.length).split("\n")) nl.push(t);
      } else {
        nl = next.split("\n");
        const lim = Math.min(nl.length, lines.length);
        for (d = 0; d < lim && nl[d] === lines[d]; d++);
        while (s < lim - d && nl[nl.length - 1 - s] === lines[lines.length - 1 - s]) s++;
      }
      const nt = toks.slice(0, d);
      const ns = states.slice(0, d + 1);
      let st = states[d]!;
      let i = d;
      const stop = nl.length - s;
      const emit = () => {
        const row: Tok[] = [];
        st = run(lang, nl[i]!, st, row);
        nt.push(row);
        ns.push(st);
      };
      for (; i < stop; i++) emit();
      if (s && st === states[lines.length - s]) {
        for (let j = 0; j < s; j++) {
          nt.push(toks[lines.length - s + j]!);
          ns.push(states[lines.length - s + j + 1]!);
        }
      } else for (; i < nl.length; i++) emit();
      code = next;
      lines = nl;
      toks = nt;
      states = ns;
      return toks;
    },
  };
}

// ── language names ──────────────────────────────────────────────────────────────────────────────────────────────
const NAMES: Record<Lang, string> = {
  ts: "ts mts cts typescript",
  tsx: "tsx jsx",
  js: "js mjs cjs javascript node",
  json: "json jsonc json5 webmanifest geojson",
  css: "css scss sass less",
  html: "html htm xhtml xml svg vue svelte astro",
  python: "py pyi python python3",
  bash: "sh bash zsh fish ksh shell shellscript env dockerfile makefile mk console terminal",
  powershell: "ps1 psm1 psd1 powershell pwsh",
  markdown: "md mdx markdown",
  yaml: "yml yaml",
  toml: "toml ini cfg conf",
  diff: "diff patch",
  clike: "rs rust go golang c h cpp cc cxx hpp hh c++ cs csharp java kt kts kotlin swift php dart scala zig",
  text: "txt text log plain",
};
const BY_NAME = new Map<string, Lang>(Object.entries(NAMES).flatMap(([l, s]) => s.split(" ").map(n => [n, l as Lang] as const)));

/** Language of a path (extension, Dockerfile/Makefile) or of a language name or alias ("sh", "py", "typescript"). Unknown gives "text". */
export function langOf(pathOrName: string): Lang {
  const b = pathOrName.slice(Math.max(pathOrName.lastIndexOf("/"), pathOrName.lastIndexOf("\\")) + 1).toLowerCase();
  const dot = b.lastIndexOf(".");
  return BY_NAME.get(dot > 0 ? b.slice(dot + 1) : b.replace(/^\./, "")) ?? (b.startsWith("dockerfile") ? "bash" : "text");
}
