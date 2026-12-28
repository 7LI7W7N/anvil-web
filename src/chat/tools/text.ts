// Pure text helpers for the tool windows: bash output cleanup, `read` result parsing, path selectors.
import type { Lang } from "../../code/highlight";

// CSI sequences (colours, cursor moves) and OSC sequences (titles, hyperlinks).
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** ANSI stripped; a carriage return rewinds its line, so only the last progress frame of each line stays. */
export function cleanOutput(s: string): string {
  const plain = s.replace(ANSI, "").replace(/\r\n/g, "\n");
  if (!plain.includes("\r")) return plain;
  return plain
    .split("\n")
    .map(line => {
      const i = line.lastIndexOf("\r", line.length - 2);
      return i < 0 ? line.replace(/\r$/, "") : line.slice(i + 1).replace(/\r$/, "");
    })
    .join("\n");
}

export type BashOutput = { output: string; exit?: number; seconds?: number };

/** omp appends "Wall time: N seconds" and "Command exited with code N" to bash results, or answers "(no output, exit code N)". */
export function parseBash(text: string): BashOutput {
  let t = cleanOutput(text);
  let exit: number | undefined;
  let seconds: number | undefined;
  const tail = /\n*Command exited with code (-?\d+)\s*$/.exec(t);
  if (tail) {
    exit = Number(tail[1]);
    t = t.slice(0, tail.index);
  }
  const wall = /\n*Wall time: ([\d.]+) seconds?\s*$/.exec(t);
  if (wall) {
    seconds = Number(wall[1]);
    t = t.slice(0, wall.index);
  }
  const none = /^\(no output, exit code (-?\d+)\)$/.exec(t.trim());
  if (none) {
    exit = Number(none[1]);
    t = "";
  }
  return { output: t.replace(/\s+$/, ""), exit, seconds };
}

/** `file.ts:50-80`, `file.ts:50+30` or `file.ts:50` -> the file, its first line and (when the selector gives one) its last. Paths without a numeric selector are returned as is. */
export function selector(path: string): { file: string; start?: number; end?: number } {
  const m = /^(.*?):(\d+)(?:([-+,])(\d+))?$/.exec(path);
  if (!m || !m[1] || /^[a-z]$/i.test(m[1])) return { file: path };
  const start = Number(m[2]);
  const n = m[4] === undefined ? undefined : Number(m[4]);
  const end = n === undefined ? undefined : m[3] === "-" ? n : m[3] === "+" ? start + n - 1 : undefined;
  return { file: m[1], start, end };
}

/** The shell a bash call runs: its command names PowerShell or cmd, else bash. */
export function shellOf(command: string): "PowerShell" | "cmd" | "bash" {
  const m = /^\s*(?:&\s*)?(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(command);
  const exe = (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").split(/[\\/]/).pop()?.toLowerCase().replace(/\.exe$/, "");
  return exe === "powershell" || exe === "pwsh" ? "PowerShell" : exe === "cmd" ? "cmd" : "bash";
}

/** Last segment of a folder path. */
export const folderOf = (path: string | undefined): string | undefined => path?.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || undefined;

/** `read` results: an optional "[path#TAG]" header and "N:text" rows. Returns the plain text, its first line number and any trailing notice. */
export function parseRead(text: string): { code: string; start?: number; note?: string } {
  const lines = text.split("\n");
  const head = /^\[[^\]\n]+#[0-9A-Fa-f]{3,}\]$/.test(lines[0] ?? "") ? 1 : 0;
  const rows: string[] = [];
  let first: number | undefined;
  let prev = 0;
  let i = head;
  for (; i < lines.length; i++) {
    const m = /^(\d+)[:|](.*)$/.exec(lines[i]!);
    if (!m) break;
    const n = Number(m[1]);
    if (first === undefined) first = n;
    else if (n !== prev + 1) break;
    prev = n;
    rows.push(m[2]!);
  }
  if (first === undefined) return { code: text };
  const note = lines.slice(i).join("\n").trim();
  return { code: rows.join("\n"), start: first, note: note || undefined };
}

/** Value of an eval-style `language` argument. */
export function langOfName(name: string | undefined): Lang | undefined {
  switch (name?.toLowerCase()) {
    case "py":
    case "python":
      return "python";
    case "js":
    case "javascript":
      return "js";
    case "ts":
    case "typescript":
      return "ts";
    case "sh":
    case "bash":
      return "bash";
    default:
      return undefined;
  }
}
