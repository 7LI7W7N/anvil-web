// Reads the top-level scalar fields of an INCOMPLETE JSON object, as streamed by a model
// writing tool-call arguments. Single pass; the reader keeps its state between chunks.

export type PartialFields = Record<string, string | number | boolean>;

const enum S {
  Start, // before '{'
  KeyOrEnd, // after '{' or ',': expect a key or '}'
  Key, // inside a key string
  Colon,
  Value,
  Str, // inside a string value
  Prim, // number / true / false / null, collected until a delimiter
  Skip, // inside a nested object/array
  Comma,
  Done,
}

const ESC: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };

export function partialReader(): { push(chunk: string): PartialFields } {
  const out: PartialFields = {};
  let state: S = S.Start;
  let key = "";
  let cur = ""; // key text or string value decoded so far
  let esc = 0; // 0 none, 1 after backslash, 2 collecting \uXXXX
  let hex = "";
  let prim = "";
  let depth = 0; // nested depth while skipping
  let skipStr = false;
  let skipEsc = false;
  let lastHigh = false; // cur ends in a lone high surrogate

  const finishPrim = () => {
    const p = prim;
    prim = "";
    if (p === "true") out[key] = true;
    else if (p === "false") out[key] = false;
    else if (p !== "null" && p !== "") {
      const n = Number(p);
      if (Number.isFinite(n)) out[key] = n;
    }
  };

  function push(chunk: string): PartialFields {
    const n = chunk.length;
    let i = 0;
    while (i < n) {
      if (state === S.Str || state === S.Key) {
        if (esc === 1) {
          const c = chunk[i++]!;
          if (c === "u") {
            esc = 2;
            hex = "";
          } else {
            esc = 0;
            cur += ESC[c] ?? c;
            lastHigh = false;
          }
          continue;
        }
        if (esc === 2) {
          hex += chunk[i++];
          if (hex.length === 4) {
            esc = 0;
            const code = parseInt(hex, 16);
            if (!Number.isNaN(code)) cur += String.fromCharCode(code);
            lastHigh = code >= 0xd800 && code <= 0xdbff;
          }
          continue;
        }
        // fast path: copy up to the next quote or backslash
        let j = i;
        while (j < n) {
          const c = chunk.charCodeAt(j);
          if (c === 34 || c === 92) break;
          j++;
        }
        if (j > i) {
          cur += chunk.slice(i, j);
          const e = chunk.charCodeAt(j - 1);
          lastHigh = e >= 0xd800 && e <= 0xdbff;
        }
        i = j;
        if (i >= n) break;
        if (chunk.charCodeAt(i++) === 92) {
          esc = 1;
          continue;
        }
        // closing quote
        if (state === S.Key) {
          key = cur;
          state = S.Colon;
        } else {
          out[key] = cur;
          state = S.Comma;
        }
        cur = "";
        lastHigh = false;
        continue;
      }

      const ch = chunk[i++]!;
      switch (state) {
        case S.Start:
          if (ch === "{") state = S.KeyOrEnd;
          else if (ch > " " && ch !== "\uFEFF") state = S.Done;
          break;
        case S.KeyOrEnd:
          if (ch === '"') {
            state = S.Key;
            cur = "";
          } else if (ch === "}") state = S.Done;
          break;
        case S.Colon:
          if (ch === ":") state = S.Value;
          break;
        case S.Value:
          if (ch === '"') {
            state = S.Str;
            cur = "";
            // expose the (empty) value as soon as the string opens
            out[key] = "";
          } else if (ch === "{" || ch === "[") {
            state = S.Skip;
            depth = 1;
            skipStr = false;
            skipEsc = false;
          } else if (ch > " ") {
            state = S.Prim;
            prim = ch;
          }
          break;
        case S.Prim:
          if (ch === "," || ch === "}" || ch <= " ") {
            finishPrim();
            state = ch === "," ? S.KeyOrEnd : ch === "}" ? S.Done : S.Comma;
          } else prim += ch;
          break;
        case S.Skip:
          if (skipStr) {
            if (skipEsc) skipEsc = false;
            else if (ch === "\\") skipEsc = true;
            else if (ch === '"') skipStr = false;
          } else if (ch === '"') skipStr = true;
          else if (ch === "{" || ch === "[") depth++;
          else if ((ch === "}" || ch === "]") && --depth === 0) state = S.Comma;
          break;
        case S.Comma:
          if (ch === ",") state = S.KeyOrEnd;
          else if (ch === "}") state = S.Done;
          break;
        case S.Done:
          i = n;
          break;
      }
    }

    // Snapshot: shallow copy, with the in-flight string value (and half-escapes) trimmed to valid text.
    const snap: PartialFields = { ...out };
    if (state === S.Str) {
      snap[key] = lastHigh ? cur.slice(0, -1) : cur; // drop a lone high surrogate awaiting its pair
    }
    return snap;
  }

  return { push };
}

export function partialFields(json: string): PartialFields {
  return partialReader().push(json);
}

export function partialField(json: string, key: string): string | undefined {
  const v = partialFields(json)[key];
  return typeof v === "string" ? v : undefined;
}
