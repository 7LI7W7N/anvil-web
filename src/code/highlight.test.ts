import { expect, test } from "bun:test";
import { highlighter, langOf, tokenize, type Lang, type Tok } from "./highlight";

/** `kind:text` for every token that is not plain. */
const marks = (code: string, lang: Lang) =>
  tokenize(code, lang)
    .flat()
    .filter(t => t.k !== "plain")
    .map(t => `${t.k}:${t.v}`);
const joined = (rows: Tok[][]) => rows.map(r => r.map(t => t.v).join("")).join("\n");

const SAMPLES: Record<Lang, string> = {
  ts: 'import { a } from "x";\n// hi\nconst re = /ab+c/g, n = 0x1F + a / b;\nasync function foo<T>(x: string): Promise<void> {\n  return `a\n  b ${x}`; /* c\n d */ y.z(1)\n}\n',
  tsx: 'const a = <div className="x">hi {n < 3 ? <B /> : null}</div>;\n',
  js: "const o = { a: 1 }; if (o.a === 1) console.log('x', `t`);\n",
  json: '{"a": [1, 2.5e3, true, null], "b": "x\\"y", // c\n "c": {}}\n',
  css: '.a:hover, #b > p {\n  color: #fff; /* c\n x */\n  margin: -1.5px var(--x) !important;\n}\n@media (min-width: 10px) { a { b: c } }\n',
  html: "<!DOCTYPE html>\n<!-- c\n d -->\n<div class=\"a\" id='b'\n  disabled>x &amp; y</div>\n",
  python: '@dec\ndef foo(self, x: int = 3):\n    """doc\n    more"""\n    return f"a{x}" # c\n',
  bash: "#!/bin/bash\nset -e\nFOO=1 git commit -m \"a\nb\" --amend | grep -v x && echo $FOO ${BAR}\ncat <<'EOF'\nhello $x\nEOF\nls -la\n",
  powershell: 'Get-ChildItem -Path "C:\\x\\" | Where-Object { $_.Length -gt 1 } # c\n<# a\nb #>\n$x = @"\nhere\n"@\n',
  markdown: "# T\n\n- item `x` **b**\n```ts\nconst a = 1; /* c\n*/\n```\n> q\n[l](u)\n",
  yaml: 'a: 1\nb:\n  - x: "s" # c\n  - true\nc: |\n  text: here\n  more\nd: &x 2\n',
  toml: '[s]\nk = "v"\nn = 1\nd = 2024-01-02\nml = """a\nb"""\n',
  diff: "diff --git a/x b/x\nindex 1..2\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-a\n+b\n c\n",
  clike: '#include <x>\n#[derive(Debug)]\nfn main() { let s: &\'static str = "x"; let c = \'a\'; println!("hi"); }\nint x = 1; // c\n/* a\nb */\n',
  text: "plain text\n\twith tabs\r\nand CRLF\n",
};

test("langOf: extensions, filenames, aliases", () => {
  const cases: [string, Lang][] = [
    ["src/a.test.ts", "ts"], ["a.mts", "ts"], ["C:\\p\\App.tsx", "tsx"], ["x.jsx", "tsx"], ["x.mjs", "js"], ["package.json", "json"], ["tsconfig.jsonc", "json"],
    ["a.scss", "css"], ["i.html", "html"], ["i.svg", "html"], ["a.py", "python"], ["run.sh", "bash"], ["Dockerfile", "bash"], ["Dockerfile.dev", "bash"], ["Makefile", "bash"], [".env", "bash"],
    ["a.ps1", "powershell"], ["README.md", "markdown"], ["ci.yml", "yaml"], ["Cargo.toml", "toml"], ["a.patch", "diff"], ["m.rs", "clike"], ["main.go", "clike"], ["A.java", "clike"],
    ["sh", "bash"], ["py", "python"], ["typescript", "ts"], ["JSON", "json"], ["yml", "yaml"], ["notes.txt", "text"], ["noext", "text"], ["a.unknown", "text"], ["constructor", "text"], ["", "text"],
  ];
  for (const [name, lang] of cases) expect(langOf(name), name).toBe(lang);
});

test("ts: keywords, strings, numbers, comments, functions, types, regex vs division", () => {
  expect(marks('import { a } from "x"; // hi', "ts")).toEqual(["kw:import", "punct:{", "punct:}", "kw:from", 'str:"x"', "punct:;", "com:// hi"]);
  expect(marks("const n = 0x1F + 2.5e3", "ts")).toEqual(["kw:const", "op:=", "num:0x1F", "op:+", "num:2.5e3"]);
  expect(marks("a / b / c", "ts")).toEqual(["op:/", "op:/"]);
  expect(marks("x = /ab+c/g.test(s)", "ts")).toContain("str:/ab+c/g");
  expect(marks("function foo(a: string): Promise<void> {}", "ts")).toEqual(["kw:function", "fn:foo", "punct:(", "op::", "type:string", "punct:)", "op::", "type:Promise", "op:<", "kw:void", "op:>", "punct:{}"]);
  expect(marks("obj.prop.call(x)", "ts")).toEqual(["punct:.", "prop:prop", "punct:.", "fn:call", "punct:(", "punct:)"]);
  expect(marks("a.b.c(1)", "ts")).toContain("prop:b");
  expect(marks("type Foo = string", "ts").slice(0, 2)).toEqual(["kw:type", "type:Foo"]);
  expect(marks("const type = 1", "ts")).toEqual(["kw:const", "op:=", "num:1"]);
  expect(marks("MAX_SIZE + 1", "ts")).toEqual(["var:MAX_SIZE", "op:+", "num:1"]);
  expect(marks("true && undefined", "ts")).toEqual(["num:true", "op:&&", "num:undefined"]);
});

test("ts: block comment and template literal carry across lines", () => {
  const rows = tokenize("a /* x\ny\nz */ b\n`one\ntwo` c", "ts");
  expect(rows[1]).toEqual([{ k: "com", v: "y" }]);
  expect(rows[2]![0]).toEqual({ k: "com", v: "z */" });
  expect(rows[3]).toEqual([{ k: "str", v: "`one" }]);
  expect(rows[4]![0]).toEqual({ k: "str", v: "two`" });
  expect(tokenize("`a\\`\nb`", "ts")[1]![0]).toEqual({ k: "str", v: "b`" }); // escaped backtick keeps the string open
});

test("tsx: tags, closing tags, comparison stays an operator", () => {
  expect(marks('const a = <div className="x">hi</div>', "tsx")).toContain("tag:<div");
  expect(marks('const a = <div className="x">hi</div>', "tsx")).toContain("tag:</div");
  expect(marks("if (a < b) {}", "tsx")).not.toContain("tag:<");
  expect(marks("Array<string>", "tsx")).not.toContain("tag:<string");
});

test("json: keys are props, values are strings and numbers", () => {
  expect(marks('{"a": [1, -2.5e3, true], "b": "x\\"y"}', "json")).toEqual(['punct:{', 'prop:"a"', "punct::", "punct:[", "num:1", "punct:,", "num:-2.5e3", "punct:,", "kw:true", "punct:],", 'prop:"b"', "punct::", 'str:"x\\"y"', "punct:}"]);
  const m = marks('{"a": [1, true], "b": "x"}', "json");
  expect(m).toContain('prop:"a"');
  expect(m).toContain("num:1");
  expect(m).toContain("kw:true");
  expect(m).toContain('str:"x"');
  expect(marks('{"a": "unterminated', "json")).toContain('str:"unterminated');
});

test("css: selectors, properties, values, at-rules, multi-line comments", () => {
  const m = marks(".a:hover, #b > p {\n  color: #fff;\n  margin: -1.5px var(--x) !important;\n}\n@media (min-width: 10px) {}", "css");
  expect(m).toContain("tag:.a");
  expect(m).toContain("attr::hover");
  expect(m).toContain("tag:#b");
  expect(m).toContain("prop:color");
  expect(m).toContain("num:#fff");
  expect(m).toContain("num:-1.5px");
  expect(m).toContain("fn:var");
  expect(m).toContain("var:--x");
  expect(m).toContain("kw:!important");
  expect(m).toContain("kw:@media");
  expect(tokenize("/* a\nb */ c", "css")[1]![0]).toEqual({ k: "com", v: "b */" });
});

test("html: tags, attributes (also across lines), comments, entities", () => {
  const rows = tokenize('<!-- c\nd -->\n<div class="a"\n  disabled>x &amp; y</div>', "html");
  expect(rows[0]).toEqual([{ k: "com", v: "<!-- c" }]);
  expect(rows[1]![0]).toEqual({ k: "com", v: "d -->" });
  expect(rows[2]!.map(t => `${t.k}:${t.v}`)).toEqual(["tag:<div", "plain: ", "attr:class", "op:=", 'str:"a"']);
  expect(rows[3]!.map(t => `${t.k}:${t.v}`)).toEqual(["plain:  ", "attr:disabled", "tag:>", "plain:x ", "num:&amp;", "plain: y", "tag:</div>"]);
});

test("python: keywords, decorators, def names, f-strings, triple quotes, self", () => {
  expect(marks("@dec\ndef foo(self, x: int = 3):", "python")).toEqual(["meta:@dec", "kw:def", "fn:foo", "punct:(", "var:self", "punct:,", "op::", "type:int", "op:=", "num:3", "punct:)", "op::"]);
  expect(marks('return f"a{x}" # c', "python")).toEqual(["kw:return", 'str:f"a{x}"', "com:# c"]);
  const rows = tokenize('x = """a\nb # not a comment\nc"""\ny = 1', "python");
  expect(rows[1]).toEqual([{ k: "str", v: "b # not a comment" }]);
  expect(rows[2]![0]).toEqual({ k: "str", v: 'c"""' });
  expect(rows[3]!.map(t => t.k)).toContain("num");
  expect(marks('"""one line"""', "python")).toEqual(['str:"""one line"""']);
});

test("bash: commands, flags, variables, strings, comments, heredocs", () => {
  expect(marks("ls -la | grep -v x && echo $FOO ${BAR} # c", "bash")).toEqual(["fn:ls", "attr:-la", "op:|", "fn:grep", "attr:-v", "op:&&", "fn:echo", "var:$FOO", "var:${BAR}", "com:# c"]);
  expect(marks("FOO=1 cmd", "bash")[0]).toBe("var:FOO");
  expect(marks("echo a#b $#", "bash")).toEqual(["fn:echo", "var:$#"]);
  expect(marks("if [ -f x ]; then echo 'a b'; fi", "bash")).toEqual(["kw:if", "punct:[", "attr:-f", "punct:]", "op:;", "kw:then", "fn:echo", "str:'a b'", "op:;", "kw:fi"]);
  const rows = tokenize("cat <<'EOF' > f\nhello $x # no\n  EOF\necho \"a\nb\"\nls", "bash");
  expect(rows[1]).toEqual([{ k: "str", v: "hello $x # no" }]);
  expect(rows[2]).toEqual([{ k: "meta", v: "  EOF" }]);
  expect(rows[4]![0]).toEqual({ k: "str", v: 'b"' });
  expect(rows[5]![0]).toEqual({ k: "fn", v: "ls" });
  expect(tokenize("x <<< $y\nls", "bash")[1]![0]).toEqual({ k: "fn", v: "ls" }); // a here-string is not a heredoc
});

test("powershell: cmdlets, parameters, variables, strings, block comments", () => {
  const m = marks('Get-ChildItem -Path "C:\\x\\" | Where-Object { $_.Length -gt 1 } # c', "powershell");
  expect(m).toEqual(["fn:Get-ChildItem", "attr:-Path", 'str:"C:\\x\\"', "op:|", "fn:Where-Object", "punct:{", "var:$_", "attr:-gt", "num:1", "punct:}", "com:# c"]);
  const rows = tokenize("<# a\nb #> $x\nif ($x) {}", "powershell");
  expect(rows[1]![0]).toEqual({ k: "com", v: "b #>" });
  expect(rows[2]![0]).toEqual({ k: "kw", v: "if" });
});

test("markdown: headings, lists, inline code, fences use the fence language and carry state", () => {
  const rows = tokenize("# T\n- item `x` **b**\n```ts\nconst a = 1; /* c\nd */ e\n```\n> q\nafter", "markdown");
  expect(rows[0]).toEqual([{ k: "kw", v: "# T" }]);
  expect(rows[1]!.map(t => `${t.k}:${t.v}`)).toEqual(["punct:- ", "plain:item ", "str:`x`", "plain: ", "fn:**b**"]);
  expect(rows[2]).toEqual([{ k: "meta", v: "```ts" }]);
  expect(rows[3]![0]).toEqual({ k: "kw", v: "const" });
  expect(rows[4]![0]).toEqual({ k: "com", v: "d */" });
  expect(rows[5]).toEqual([{ k: "meta", v: "```" }]);
  expect(rows[6]).toEqual([{ k: "com", v: "> q" }]);
  expect(rows[7]).toEqual([{ k: "plain", v: "after" }]);
  expect(tokenize("```\n# not a heading\n```", "markdown")[1]).toEqual([{ k: "plain", v: "# not a heading" }]);
});

test("yaml: keys, lists, comments, anchors, block scalars", () => {
  const m = marks('a: 1\nb:\n  - x: "s" # c\n  - true\nd: &x 2', "yaml");
  expect(m).toEqual(["prop:a", "punct::", "num:1", "prop:b", "punct::", "punct:  -", "prop:x", "punct::", 'str:"s"', "com:# c", "punct:  -", "num:true", "prop:d", "punct::", "var:&x", "num:2"]);
  const rows = tokenize("c: |\n  text: here\n\n  more\nd: 2", "yaml");
  expect(rows[1]).toEqual([{ k: "str", v: "  text: here" }]);
  expect(rows[3]).toEqual([{ k: "str", v: "  more" }]);
  expect(rows[4]![0]).toEqual({ k: "prop", v: "d" });
});

test("toml: sections, keys, strings, dates, multi-line strings", () => {
  expect(marks('[s]\nk = "v"\nd = 2024-01-02\nok = true', "toml")).toEqual(["tag:[s]", "prop:k", "op:=", 'str:"v"', "prop:d", "op:=", "num:2024-01-02", "prop:ok", "op:=", "num:true"]);
  expect(tokenize('a = """x\ny"""\nb = 1', "toml")[1]![0]).toEqual({ k: "str", v: 'y"""' });
});

test("diff: add, del, meta; file headers only before the first hunk", () => {
  const rows = tokenize("diff --git a/x b/x\nindex 1..2\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-a\n+b\n c\n--- bad\n+++ worse\n\\ No newline at end of file", "diff");
  expect(rows.map(r => r[0]!.k)).toEqual(["meta", "meta", "meta", "meta", "meta", "del", "add", "plain", "del", "add", "meta"]);
});

test("clike: rust, c, java style", () => {
  const m = marks("#include <x>\n#[derive(Debug)]\nfn main() { let s: &'static str = \"x\"; let c = 'a'; println!(\"hi\"); }\nint x = 1; // c", "clike");
  expect(m).toContain("meta:#include");
  expect(m).toContain("meta:#[derive(Debug)]");
  expect(m).toContain("kw:fn");
  expect(m).toContain("fn:main");
  expect(m).toContain("attr:'static");
  expect(m).toContain("str:'a'");
  expect(m).toContain("fn:println");
  expect(m).toContain("type:int");
  expect(m).toContain("com:// c");
  expect(marks("$name = 1;", "clike")).toContain("var:$name");
});

test("text: one plain token per line", () => {
  expect(tokenize("a b\n\nc", "text")).toEqual([[{ k: "plain", v: "a b" }], [], [{ k: "plain", v: "c" }]]);
});

test("every language: joined tokens equal the input exactly, with no empty tokens", () => {
  for (const [lang, code] of Object.entries(SAMPLES) as [Lang, string][]) {
    const rows = tokenize(code, lang);
    expect(rows.length, lang).toBe(code.split("\n").length);
    expect(joined(rows), lang).toBe(code);
    for (const t of rows.flat()) expect(t.v.length, `${lang} ${t.k}`).toBeGreaterThan(0);
  }
});

test("every language: random and truncated input never throws and always round-trips", () => {
  const alphabet = "ab1 _\t\n\"'`/*#<>{}()[]$@!-=+.,:;\\|&\r~é";
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (const lang of Object.keys(SAMPLES) as Lang[]) {
    for (let n = 0; n < 60; n++) {
      let code = "";
      for (let i = 0, len = Math.floor(rand() * 80); i < len; i++) code += alphabet[Math.floor(rand() * alphabet.length)];
      expect(joined(tokenize(code, lang)), `${lang} ${JSON.stringify(code)}`).toBe(code);
    }
    const sample = SAMPLES[lang];
    for (let cut = 0; cut <= sample.length; cut += 3) expect(joined(tokenize(sample.slice(0, cut), lang))).toBe(sample.slice(0, cut));
  }
});

test("highlighter: appending in arbitrary chunks equals a full tokenize at every step", () => {
  let seed = 3;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (const [lang, code] of Object.entries(SAMPLES) as [Lang, string][]) {
    const h = highlighter(lang);
    for (let at = 0; at < code.length; ) {
      at = Math.min(code.length, at + 1 + Math.floor(rand() * 12));
      expect(h.update(code.slice(0, at)), `${lang} @${at}`).toEqual(tokenize(code.slice(0, at), lang));
    }
  }
});

test("highlighter: arbitrary edits (middle insert, delete, replace, shrink) equal a full tokenize", () => {
  const base = SAMPLES.ts + SAMPLES.ts;
  const edits = [
    base,
    base.replace("a /* c", "a /* c */"),
    base.replace("/* c\n d */", "// c\n d"),
    base.replace("`a\n", "`a"),
    base.replace("const re", "/*\nconst re"),
    base.slice(0, 40),
    "",
    base,
    `${base}\n`,
    base.split("\n").slice(3).join("\n"),
  ];
  const h = highlighter("ts");
  for (const code of edits) expect(h.update(code)).toEqual(tokenize(code, "ts"));
  const md = highlighter("markdown");
  for (const code of ["a\n```ts\nx /* y\n```\nb", "a\n```ts\nx /* y\n```\nb\n```", "a\n```\nx /* y\n```\nb"]) expect(md.update(code)).toEqual(tokenize(code, "markdown"));
});

test("highlighter: unchanged leading lines and states are reused by reference", () => {
  const h = highlighter("ts");
  const a = h.update("const a = 1;\n/* c\nstill\n");
  const b = h.update("const a = 1;\n/* c\nstill\nend */ x");
  expect(b[0]).toBe(a[0]);
  expect(b[1]).toBe(a[1]);
  expect(b[2]).toBe(a[2]);
  expect(b[3]![0]).toEqual({ k: "com", v: "end */" });
  const c = h.update("const a = 1;\n/* c\nstill\nend */ x y");
  expect(c[2]).toBe(b[2]);
  const d = h.update("const a = 1;\nlet z = 0;\nstill\nend */ x y"); // line 1 no longer opens a comment: later lines must change
  expect(d).toEqual(tokenize("const a = 1;\nlet z = 0;\nstill\nend */ x y", "ts"));
  const e = h.update("const a = 1;\nlet z = 0;\nstill\nend */ x y\nmore");
  expect(e[1]).toBe(d[1]);
  expect(e[2]).toBe(d[2]);
});

test("speed: 5,000 lines of TypeScript tokenise quickly, and appending to a long file is cheap", () => {
  const block = SAMPLES.ts;
  const code = Array.from({ length: 700 }, () => block).join("").split("\n").slice(0, 5000).join("\n");
  tokenize(code, "ts"); // warm the regex compiler
  const t0 = performance.now();
  const rows = tokenize(code, "ts");
  const full = performance.now() - t0;
  expect(rows.length).toBe(5000);
  console.log(`tokenize 5000 lines ts: ${full.toFixed(1)} ms`);
  expect(full).toBeLessThan(250);

  const h = highlighter("ts");
  h.update(code);
  const t1 = performance.now();
  let grown = code;
  for (let i = 0; i < 100; i++) {
    grown += "\nconst extra = foo(1, 2);";
    h.update(grown);
  }
  const append = (performance.now() - t1) / 100;
  console.log(`append one line to 5000: ${append.toFixed(2)} ms per update`);
  expect(append).toBeLessThan(20);
});
