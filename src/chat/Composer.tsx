import { Paperclip, Square } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import PromptBar, { type PromptBarModel, type PromptBarSource } from "../components/reactbits/PromptBar/PromptBar";
import type { Mention } from "../components/reactbits/MentionDeck/MentionDeck";
import { Dictation } from "./Dictation";
import { api } from "../lib/api";
import type { ModelRef, SlashCommand } from "../lib/live";
import type { Roles } from "../lib/protocol";
import { usePalette } from "../shell/colors";

export type ImageContent = { type: "image"; data: string; mimeType: string };
export type SendOpts = {
  images: ImageContent[];
  /** Full role selector (may carry a `:<thinking>` suffix). Set only when the user picked a model different from the one in effect. */
  model?: string;
  /** Sent while the agent runs: queue after the turn (Alt+Enter) instead of steering it. */
  followUp?: boolean;
};

const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const FALLBACK_LEVELS = ["off", "low", "medium", "high"];
const NON_CHAT_ROLES = new Set(["image", "web", "speech", "dictation"]);
const FILE_CAP = 1500;

/** `provider/id:high` → model `provider/id` + thinking `high`. Only known thinking words count as a suffix (`:free` etc. stay). */
export function splitSelector(sel: string): { model: string; thinking?: string } {
  const i = sel.lastIndexOf(":");
  if (i > 0 && THINKING.includes(sel.slice(i + 1))) return { model: sel.slice(0, i), thinking: sel.slice(i + 1) };
  return { model: sel };
}

function resolveRole(roles: Roles, value: string, depth = 0): string {
  const first = (value.split(",")[0] ?? "").trim();
  if (depth < 3 && (first.startsWith("@") || first === "*")) return resolveRole(roles, roles[first === "*" ? "default" : first.slice(1)] ?? "", depth + 1);
  return first;
}

type ModelMenu = { models: PromptBarModel[]; selectors: Record<string, string>; defaultKey: string };

function buildModels(roles: Roles | null, current?: ModelRef): ModelMenu {
  const models: PromptBarModel[] = [];
  const selectors: Record<string, string> = {};
  const cur = current ? `${current.provider}/${current.id}` : undefined;
  let defaultKey = "";
  for (const [role, value] of Object.entries(roles ?? {})) {
    if (NON_CHAT_ROLES.has(role)) continue;
    const sel = resolveRole(roles ?? {}, value);
    if (!sel) continue;
    selectors[role] = sel;
    models.push({ key: role, name: role, tag: splitSelector(sel).model.split("/").slice(1).join("/") });
    if (!defaultKey && cur && splitSelector(sel).model === cur) defaultKey = role;
  }
  if (cur && !defaultKey) {
    selectors.current = cur;
    models.unshift({ key: "current", name: current?.name ?? cur, tag: current?.id });
    defaultKey = "current";
  }
  if (!defaultKey) defaultKey = models.find(m => m.key === "default")?.key ?? models[0]?.key ?? "";
  return { models, selectors, defaultKey };
}

let rolesCache: Promise<Roles | null> | undefined;
type FileList = { files: string[]; error?: string };
const filesCache = new Map<string, Promise<FileList>>();

function useCached<T>(load: () => Promise<T>, deps: unknown[], init: T): T {
  const [v, setV] = useState(init);
  useEffect(() => {
    let live = true;
    void load().then(r => live && setV(r));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return v;
}

function pickImages(): Promise<File[]> {
  const { promise, resolve } = Promise.withResolvers<File[]>();
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/gif,image/webp";
  input.multiple = true;
  input.onchange = () => resolve([...(input.files ?? [])]);
  input.oncancel = () => resolve([]);
  input.click();
  return promise;
}

function toImage(f: File): Promise<ImageContent> {
  const { promise, resolve, reject } = Promise.withResolvers<ImageContent>();
  const r = new FileReader();
  r.onload = () => {
    const url = String(r.result);
    resolve({ type: "image", data: url.slice(url.indexOf(",") + 1), mimeType: f.type || "image/png" });
  };
  r.onerror = () => reject(r.error);
  r.readAsDataURL(f);
  return promise;
}

// The global :focus-visible ring is unlayered and beats PromptBar's own `outline-none`; the bar already shows focus.
const LIST_CAP = "[data-pb] [role=listbox]:not([data-deck]){max-height:min(40dvh,18rem);overflow-y:auto;overscroll-behavior:contain}[data-pb] textarea:focus-visible{outline:0}@media(max-height:500px){[data-pb] [data-deck]{max-height:calc(100dvh - 240px)}}";

// PromptBar's controls are vendored at 28px and VoicePill (dictation) at 32px; a coarse pointer gets 44px without touching either file.
// The model name truncates instead of pushing send off a 390px bar.
const ICON_BTNS = ["Add files and sources", "Dictate", "Stop dictation", "Send", "Stop"].map(l => `[data-pb] button[aria-label="${l}"]`).join(",");
const PICKER_BTNS = ["Choose model", "Choose effort"].map(l => `[data-pb] button[aria-label="${l}"]`).join(",");
const COARSE = `@media(pointer:coarse){${ICON_BTNS}{min-width:44px;min-height:44px}${PICKER_BTNS}{min-height:44px}[data-pb] button[aria-label="Choose model"]{flex:0 1 auto;min-width:9ch;max-width:40%;overflow:hidden}[data-pb] button[aria-label="Choose model"]>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}`;

export type ComposerProps = {
  cwd: string;
  /** False until the session state is loaded; PromptBar only reads its defaults on mount, so it remounts once when this flips. */
  ready: boolean;
  /** Agent running: Enter sends a steer (Alt+Enter a follow-up) and Stop stays available beside the hint. */
  busy?: boolean;
  currentModel?: ModelRef;
  thinkingLevel?: string;
  levels?: string[];
  commands?: SlashCommand[];
  placeholder?: string;
  /** Programmatic draft (Edit & resend): a new object replaces the text. */
  fill?: { text: string };
  /** Rendered above the bar, e.g. queued-message chips. */
  above?: ReactNode;
  onSend: (text: string, opts: SendOpts) => void;
  onStop?: () => void;
  onEffort?: (level: string) => void;
  /** Inside a card (Home): fill the parent width, no outer padding. Default: the chat's centered 768px bar. */
  inline?: boolean;
  /** Draws the bar as a field: bg-coloured fill inside a 1px line border that turns accent on focus. */
  outlined?: boolean;
};

export function Composer({ cwd, ready, busy, currentModel, thinkingLevel, levels, commands, placeholder, fill, above, onSend, onStop, onEffort, inline, outlined }: ComposerProps) {
  const pal = usePalette();
  const roles = useCached(() => (rolesCache ??= api.roles().catch(() => null)), [], null);
  const { files, error: filesError } = useCached<FileList>(
    () => {
      let p = filesCache.get(cwd);
      if (!p) {
        p = api.files(cwd).then(
          files => ({ files }),
          (e: unknown) => {
            // A failure is not cached: the folder may become listable once a session has run in it.
            filesCache.delete(cwd);
            const msg = e instanceof Error ? e.message : "";
            return { files: [], error: /known session directory/.test(msg) ? "Files are available once a session has run in this folder" : msg || "Could not list files" };
          },
        );
        filesCache.set(cwd, p);
      }
      return p;
    },
    [cwd],
    { files: [] },
  );
  const menu = buildModels(roles, currentModel);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const applied = useRef(menu.defaultKey);
  const imgs = useRef(new Map<string, ImageContent>());

  // Keep `applied` in step with the remount that picks up the real default.
  const modelKey = `${ready}:${roles ? "r" : "-"}`;
  const lastKey = useRef(modelKey);
  if (lastKey.current !== modelKey) {
    lastKey.current = modelKey;
    applied.current = menu.defaultKey;
  }

  // Typing @ opens the MentionDeck over the project's files; the + menu only carries the image picker.
  const sources: PromptBarSource[] = [
    { key: "__attach", name: "Attach image", description: "from this device", icon: Paperclip, attach: true },
  ];
  const mentions: Mention[] = files.slice(0, FILE_CAP).map(p => {
    const cut = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return { id: p, name: p.slice(cut + 1), type: "document", detail: cut > 0 ? p.slice(0, cut) : undefined };
  });
  const efforts = levels?.length ? levels : FALLBACK_LEVELS;
  // PromptBar only exposes `fill` (replace the draft), so dictation reads its textarea and appends to it.
  const wrap = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(fill);
  useEffect(() => setDraft(fill), [fill]);
  const insert = (text: string) => {
    const cur = wrap.current?.querySelector<HTMLTextAreaElement>("textarea")?.value.trimEnd() ?? "";
    setDraft({ text: cur ? `${cur} ${text}` : text });
  };

  return (
    <div ref={wrap} data-pb className={inline ? "" : "shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"}>
      <style>{LIST_CAP + COARSE}</style>
      <div className={inline ? "w-full" : "mx-auto w-full max-w-3xl"}>
        {above || busy ? (
          <div className="mb-2 flex flex-col gap-1.5">
            {above}
            {busy ? (
              <div className="flex t-meta min-h-8 items-center justify-between gap-3">
                <span>
                  <span className="max-sm:hidden">
                    <kbd className="kbd">Enter</kbd> steers now · <kbd className="kbd">Alt</kbd>+<kbd className="kbd">Enter</kbd> queues after this turn
                  </span>
                  <span className="sm:hidden">Sends as a steer</span>
                </span>
                <button type="button" onClick={onStop} className="ghost cursor-target flex shrink-0 items-center gap-1.5 px-2.5 py-1 text-err pointer-coarse:h-11">
                  <Square size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" />
                  Stop
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        {/* Mic floats inside the box on the action row, left of Send; recording expands leftward over the row. */}
        <div className="flex items-end">
          <div className={`relative flex min-w-0 flex-1 justify-center ${outlined ? "border border-line transition-colors duration-200 hover:border-faint focus-within:border-accent hover:focus-within:border-accent" : ""}`}>
          <PromptBar
            key={modelKey}
            width={inline ? 4096 /* PromptBar caps at 100% of its parent */ : 768}
            placeholder={busy ? "Steer the agent…  (Alt+Enter to queue after the turn)" : (placeholder ?? "Message omp…  /commands  @files")}
            background={outlined ? "var(--color-bg)" : "var(--color-surface)"}
            color="var(--color-fg)"
            menuBackground="var(--color-raised)"
            sparkColor={pal.accent}
            radius={0}
            sources={sources}
            mentions={mentions}
            mentionsEmpty={filesError}
            commands={(commands ?? []).map(c => ({ key: c.name, name: c.name, description: c.description }))}
            models={menu.models}
            defaultModel={menu.defaultKey}
            efforts={efforts}
            defaultEffort={thinkingLevel}
            onEffortChange={onEffort}
            busy={busy}
            fill={draft}
            onStop={onStop}
            onAttach={async pasted => {
              const files = pasted ?? (await pickImages());
              const names: string[] = [];
              for (const f of files) {
                const base = f.name || "pasted.png";
                let name = base;
                for (let n = 2; imgs.current.has(name); n++) name = `${n}-${base}`;
                imgs.current.set(name, await toImage(f));
                names.push(name);
              }
              return names;
            }}
            onSend={(text, d) => {
              const images = d.attachments.flatMap(n => imgs.current.get(n) ?? []);
              imgs.current.clear();
              let model: string | undefined;
              if (d.model && d.model.key !== applied.current) {
                applied.current = d.model.key;
                model = menuRef.current.selectors[d.model.key];
              }
              onSend(text, { images, model, followUp: d.followUp });
            }}
          />
          <div className="absolute right-12 bottom-3 pointer-coarse:right-14 pointer-coarse:bottom-2.5">
            <Dictation onText={insert} background={outlined ? "var(--color-bg)" : "var(--color-surface)"} />
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}
