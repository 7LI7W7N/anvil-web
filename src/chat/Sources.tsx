import { File, FileImage, FileText, Globe } from "lucide-react";
import type { CSSProperties } from "react";
import SourceStack, { type Citation } from "../components/reactbits/SourceStack/SourceStack";
import { LangIcon, langOfFile } from "../github/LangIcon";
import { isRec } from "../lib/util";
import { textOf, type CallBlock, type Msg, type ToolResultMsg } from "./model";

// What a reply used, read from the transcript's own tool calls: web_search result URLs, URLs and files passed to `read`.

const MAX_SOURCES = 30;
const HTTP = /^https?:\/\//i;
/** omp's web_search text: `[n] Title (3d ago)\n    https://url\n    snippet`. */
const SEARCH_HIT = /^\[\d+\][ \t]+(.+?)(?:[ \t]+\([^)\n]*\bago\))?[ \t]*\n[ \t]+(https?:\/\/\S+)[ \t]*\n?([^\n]*)/gm;
/** `file.ts:10-20`, `file.md:raw`, `url:raw` selectors are not part of the path. */
const SELECTOR = /:(?:raw|\d+(?:[-+,]\S*)?)$/i;

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i;
const TEXT = /\.(txt|log|csv|tsv|rst|org)$/i;

/** A file's language mark (brand colour, one neutral colour in mono), else a generic image, text or file glyph. Fixed px
 *  sizes: simple-icons fill their 24 box edge to edge while lucide keeps a 2 px inset, so 16 and 18 read as the same size. */
function fileIcon(name: string) {
  const lang = langOfFile(name);
  if (lang) return <LangIcon name={lang} size={16} />;
  const I = IMAGE.test(name) ? FileImage : TEXT.test(name) ? FileText : File;
  return <I size={18} strokeWidth={1.8} aria-hidden="true" />;
}

const webCite = (url: string, title: string, excerpt?: string): Citation => ({
  publisher: host(url),
  title: title || host(url),
  href: url,
  excerpt: excerpt || undefined,
  icon: <Globe size={18} strokeWidth={1.8} aria-hidden="true" />,
});

function fromCall(call: CallBlock, result: ToolResultMsg | undefined): Citation[] {
  if (!result || result.isError) return [];
  if (call.name === "web_search") {
    const out: Citation[] = [];
    for (const m of textOf(result.content).matchAll(SEARCH_HIT)) {
      const [, title = "", url = "", snippet = ""] = m;
      out.push(webCite(url, title.trim(), snippet.replace(/\*\*/g, "").trim().slice(0, 180)));
    }
    return out;
  }
  if (call.name !== "read") return [];
  const raw = isRec(call.arguments) && typeof call.arguments.path === "string" ? call.arguments.path.trim() : "";
  if (!raw) return [];
  if (HTTP.test(raw)) {
    const url = raw.replace(SELECTOR, "");
    const u = (() => {
      try {
        return new URL(url);
      } catch {
        return undefined;
      }
    })();
    return [webCite(url, u ? `${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}` : url, url)];
  }
  if (raw.includes("://")) return []; // skill://, local://, artifact:// are omp internals, not sources
  const path = raw.replace(SELECTOR, "");
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return [{ publisher: "File", title: name, href: path, excerpt: path, icon: fileIcon(name) }];
}

/**
 * Sources per assistant message index: a turn's sources hang under the last assistant message of that turn that has text.
 * The turn still in progress gets none until it settles, so the stack does not appear and then move.
 */
export function sourcesByMessage(messages: readonly Msg[], results: ReadonlyMap<string, ToolResultMsg>, settled: boolean): Map<number, Citation[]> {
  const out = new Map<number, Citation[]>();
  let found = new Map<string, Citation>();
  let anchor = -1;
  const close = (ended: boolean) => {
    if (found.size && anchor >= 0 && (ended || settled)) {
      const list = [...found.values()];
      // Web pages first, then files.
      out.set(anchor, [...list.filter(c => HTTP.test(c.href)), ...list.filter(c => !HTTP.test(c.href))].slice(0, MAX_SOURCES));
    }
    found = new Map();
    anchor = -1;
  };
  messages.forEach((m, i) => {
    if (m.role === "user") return close(true);
    if (m.role !== "assistant") return;
    if (m.content.some(b => b.type === "text" && b.text.trim())) anchor = i;
    for (const b of m.content) if (b.type === "toolCall") for (const c of fromCall(b, results.get(b.id))) if (!found.has(c.href)) found.set(c.href, c);
  });
  close(false);
  return out;
}

const STYLE = { "--ss-justify": "flex-start" } as CSSProperties;

export function SourcesBar({ sources }: { sources: readonly Citation[] }) {
  return (
    <SourceStack
      sources={sources}
      iconSize={typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? 44 : undefined}
      width={380}
      radius={0}
      surfaceColor="var(--color-surface)"
      color="var(--color-fg)"
      lineColor="var(--color-line)"
      wellColor="var(--color-bg)"
      avatarColor="var(--color-surface)"
      style={STYLE}
    />
  );
}
