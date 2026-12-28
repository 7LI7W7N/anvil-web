import { useEffect, useState, type ReactNode } from "react";
import { Moon, Sun, Turtle, Rabbit, Volume2, VolumeX } from "lucide-react";
import ElasticSlider from "../components/reactbits/ElasticSlider/ElasticSlider";
import GlideSelect from "../components/reactbits/GlideSelect/GlideSelect";
import { Switch } from "../skills/controls";
import { api } from "../lib/api";
import type { Info, ModelInfo, Roles } from "../lib/protocol";
import { usePalette } from "./colors";
import { setPrefs, usePrefs } from "./prefs";
import { BACKDROPS } from "./Backdrop";
import { toggleSpeech, useSpeech, VOICES } from "../chat/speech";
import { haptic } from "../lib/haptics";
import { currentSubscription, disablePush, enablePush, pushSupported, testPush } from "../lib/push";
import { SetupSteps } from "../calendar/CalendarView";
import { calendar, useCalendar } from "../calendar/data";
import { LEADS } from "../calendar/types";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";

const SAMPLE = "Hi, I'm the voice that reads replies in Anvil. Pick whoever sounds best to you.";

/** GlideSelect look shared by the Settings pickers. */
const useSelect = () => ({ ...usePalette().glide, textColor: "#ffffff", radius: 0 }) as const;

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="glass p-4 sm:p-5">
      <h2 className="t-section mb-4">{title}</h2>
      {children}
    </section>
  );
}

/** Per-role save state: undefined = untouched, "saving", "saved" or an error message. */
type Save = Record<string, string | undefined>;

function RolesEditor() {
  const select = useSelect();
  const [roles, setRoles] = useState<Roles | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [err, setErr] = useState("");
  const [save, setSave] = useState<Save>({});
  const [customRole, setCustomRole] = useState("");
  const [custom, setCustom] = useState("");

  useEffect(() => {
    Promise.all([api.roles(), api.models()])
      .then(([r, m]) => {
        setRoles(r);
        setModels(m);
        setCustomRole(Object.keys(r)[0] ?? "");
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);

  const apply = async (role: string, selector: string) => {
    setSave((s) => ({ ...s, [role]: "saving" }));
    try {
      setRoles(await api.setRole(role, selector));
      setSave((s) => ({ ...s, [role]: "saved" }));
    } catch (e) {
      setSave((s) => ({ ...s, [role]: e instanceof Error ? e.message : String(e) }));
    }
  };

  if (err) return <p role="alert" className="t-body text-err">{err}</p>;
  if (!roles) return <p className="t-body text-muted">Loading…</p>;

  // openrouter alone lists ~600 models; assigned selectors stay selectable, anything else goes through the text field.
  const base = models.filter((m) => m.provider !== "openrouter").map((m) => m.selector);
  const optionsFor = (current: string) => (base.includes(current) || !current ? base : [current, ...base]);
  const names = Object.keys(roles);

  return (
    <div className="flex flex-col gap-3">
      {names.map((role) => {
        const s = save[role];
        return (
          <div key={role} className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
            <span className="t-row w-24 shrink-0 font-mono text-accent-soft">{role}</span>
            <div className="gs-scroll min-w-0 max-w-full">
              <GlideSelect
                {...select}
                ariaLabel={`Model for ${role}`}
                menuWidth={340}
                options={optionsFor(roles[role] ?? "")}
                value={roles[role] ?? ""}
                onChange={(sel) => apply(role, sel)}
                className="cursor-target max-w-full pointer-coarse:[&>button]:min-h-11"
              />
            </div>
            <span
              aria-live="polite"
              className={`t-meta min-h-4 ${s === "saved" ? "text-ok" : s === "saving" ? "" : "text-err"}`}
            >
              {s === "saving" ? "Saving…" : s === "saved" ? "Saved" : s}
            </span>
          </div>
        );
      })}

      <form
        className="mt-3 flex flex-col gap-2 border-t border-line/70 pt-4 sm:flex-row sm:items-center"
        onSubmit={(e) => {
          e.preventDefault();
          const sel = custom.trim();
          if (customRole && sel) apply(customRole, sel).then(() => setCustom(""));
        }}
      >
        <div className="gs-scroll shrink-0">
          <GlideSelect
            {...select}
            ariaLabel="Role for custom selector"
            menuWidth={160}
            options={names}
            value={customRole}
            onChange={setCustomRole}
            className="cursor-target pointer-coarse:[&>button]:min-h-11"
          />
        </div>
        <label className="sr-only" htmlFor="custom-selector">
          Custom model selector
        </label>
        <input
          id="custom-selector"
          className="field cursor-target min-w-0 font-mono text-[13px] pointer-coarse:h-11 sm:flex-1"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="Any selector, e.g. openrouter/vendor/model:high"
        />
        <button
          type="submit"
          disabled={!custom.trim()}
          className="cta cursor-target h-[34px] shrink-0 px-4 pointer-coarse:h-11"
        >
          Set
        </button>
      </form>
    </div>
  );
}

function PushControl() {
  const [sub, setSub] = useState<PushSubscription | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    void currentSubscription().then(setSub, () => setSub(null));
  }, []);
  const run = (f: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMsg("");
    f()
      .then(
        () => setMsg(done),
        (e: unknown) => setMsg(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => setBusy(false));
  };
  if (!pushSupported()) {
    return <p className="t-meta m-0">Push needs the https address (Tailscale) or localhost, in a browser with Web Push.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="t-row">
        Push on this device
        <span className="t-meta ml-2">finished runs, questions and approvals, meeting summaries</span>
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {sub ? (
          <>
            <button type="button" disabled={busy} className="cta cursor-target h-9 px-3 disabled:opacity-50 pointer-coarse:h-11" onClick={() => run(() => testPush(sub), "Test sent. It should arrive in a few seconds.")}>
              Send test
            </button>
            <button type="button" disabled={busy} className="ghost cursor-target h-9 px-3 disabled:opacity-50 pointer-coarse:h-11" onClick={() => run(() => disablePush().then(() => setSub(null)), "Push is off on this device.")}>
              Turn off
            </button>
          </>
        ) : (
          <button type="button" disabled={busy || sub === undefined} className="cta cursor-target h-9 px-3 disabled:opacity-50 pointer-coarse:h-11" onClick={() => run(() => enablePush().then(setSub), "Push is on. Lock the screen and try a run.")}>
            Turn on
          </button>
        )}
        <span aria-live="polite" className="t-meta">
          {msg}
        </span>
      </div>
    </div>
  );
}

function CalendarControl() {
  const select = useSelect();
  const { data, error, reload } = useCalendar();
  if (!data) return <p className="t-body m-0 text-muted">{error || "Loading…"}</p>;
  const status = data.state === "ok" ? "Signed in. Reads and writes go through Google's Workspace CLI; nothing is stored here." : data.state === "signed-out" ? "Not signed in." : data.message ?? "Calendar is unavailable.";
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className={`t-body m-0 break-words ${data.state === "ok" ? "" : "text-muted"}`}>{status}</p>
      {data.state === "signed-out" ? <SetupSteps /> : null}
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
        <span className="t-row w-24 shrink-0">Reminder</span>
        <GlideSelect
          {...select}
          ariaLabel="Reminder lead time"
          menuWidth={160}
          options={LEADS.map((m) => ({ value: String(m), label: m === 0 ? "Off" : `${m} min before` }))}
          value={String(data.lead)}
          onChange={(v) => void calendar.setLead(Number(v)).then(() => reload(), (e: unknown) => toast({ title: "Could not save", description: errText(e), tone: "error" }))}
          className="cursor-target max-w-full pointer-coarse:[&>button]:min-h-11"
        />
      </div>
      <p className="t-meta m-0">A push notification per event, sent by the server even with no tab open. Tapping it opens the Meet link when there is one.</p>
    </div>
  );
}

export function Settings() {
  const { vibe, cursor, anim, backdrop, haptics, voice, voiceSpeed, theme } = usePrefs();
  const pal = usePalette();
  const select = useSelect();
  const previewing = useSpeech("settings-preview");
  const [info, setInfo] = useState<Info | null>(null);
  const [infoErr, setInfoErr] = useState("");
  useEffect(() => {
    api.info().then(setInfo, (e: unknown) => setInfoErr(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <div data-smooth className="h-full overflow-y-auto pt-safe pr-safe pb-safe">
      <div className="mx-auto flex w-full max-w-[675px] flex-col gap-5 px-4 py-6 min-[968px]:px-8 min-[3000px]:grid min-[3000px]:max-w-[1400px] min-[3000px]:grid-cols-2 min-[3000px]:items-start">
        <header className="flex items-end justify-between gap-4 min-[3000px]:col-span-2">
          <h1 className="t-title m-0">Settings</h1>
          <p className="t-meta m-0 font-mono" aria-live="polite">
            {info ? `omp ${info.ompVersion} · rpc v${info.protocolVersion}` : infoErr ? "omp version unavailable" : "…"}
          </p>
        </header>

        <div className="flex min-w-0 flex-col gap-5">
        <Card title="Appearance">
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <span className="t-row">
                Vibe
                <span className="t-meta ml-2">background intensity</span>
              </span>
              <ElasticSlider
                ariaLabel="Vibe"
                value={vibe}
                onChange={(v) => setPrefs({ vibe: Math.round(v) })}
                valuePosition="top"
                leftIcon={<Moon size={18} strokeWidth={1.75} />}
                rightIcon={<Sun size={18} strokeWidth={1.75} />}
                rangeColor={pal.mid}
                iconColor={pal.soft}
                radius={0}
                className="cursor-target w-full max-w-sm text-accent-soft"
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
              <span className="t-row w-24 shrink-0">Theme</span>
              <GlideSelect
                {...select}
                ariaLabel="Theme"
                menuWidth={160}
                options={[
                  { value: "purple", label: "Purple" },
                  { value: "mono", label: "Mono" },
                ]}
                value={theme}
                onChange={(v) => setPrefs({ theme: v === "mono" ? "mono" : "purple" })}
                className="cursor-target max-w-full pointer-coarse:[&>button]:min-h-11"
              />
            </div>
            <div className="flex items-center justify-between gap-4 sm:justify-start">
              <span className="t-row sm:w-48">Custom cursor</span>
              <Switch on={cursor} label="Custom cursor" onChange={(v) => setPrefs({ cursor: v })} />
            </div>
            <div className="flex items-center justify-between gap-4 sm:justify-start">
              <span className="t-row sm:w-48">Animated backgrounds</span>
              <Switch on={anim} label="Animated backgrounds" onChange={(v) => setPrefs({ anim: v })} />
            </div>
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
              <span className="t-row w-24 shrink-0">Background</span>
              <GlideSelect
                {...select}
                ariaLabel="Background animation"
                menuWidth={200}
                options={BACKDROPS.map((b) => ({ value: b.id, label: b.label }))}
                value={BACKDROPS.some((b) => b.id === backdrop) ? backdrop : (BACKDROPS[0]?.id ?? "none")}
                onChange={(v) => setPrefs({ backdrop: v })}
                className="cursor-target max-w-full pointer-coarse:[&>button]:min-h-11"
              />
            </div>
          </div>
        </Card>

        <Card title="Notifications">
          <div className="flex flex-col gap-5">
            <PushControl />
            <div className="flex items-center justify-between gap-4 sm:justify-start">
              <span className="t-row sm:w-48">Haptic feedback</span>
              <Switch on={haptics} label="Haptic feedback" onChange={(v) => {
                setPrefs({ haptics: v });
                if (v) haptic("success");
              }} />
            </div>
          </div>
        </Card>

        <Card title="Calendar">
          <CalendarControl />
        </Card>

        </div>
        <div className="flex min-w-0 flex-col gap-5">
        <Card title="Read aloud">
          <div className="flex flex-col gap-5">
            <p className="t-meta m-0">Kokoro-82M on this PC's GPU. The first use downloads about 330 MB.</p>
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
              <span className="t-row w-24 shrink-0">Voice</span>
              <div className="gs-scroll min-w-0 max-w-full">
                <GlideSelect
                  {...select}
                  ariaLabel="Read-aloud voice"
                  menuWidth={260}
                  options={VOICES.map((v) => ({ value: v.id, label: v.label }))}
                  value={voice}
                  onChange={(v) => setPrefs({ voice: v })}
                  className="cursor-target max-w-full pointer-coarse:[&>button]:min-h-11"
                />
              </div>
              <button
                type="button"
                onClick={() => toggleSpeech("settings-preview", SAMPLE)}
                className="ghost cursor-target flex h-9 shrink-0 items-center gap-1.5 self-start px-3 sm:self-auto pointer-coarse:h-11"
              >
                {previewing ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
                {previewing === "loading" ? "Loading…" : previewing ? "Stop" : "Preview"}
              </button>
            </div>
            <div className="flex flex-col gap-2">
              <span className="t-row">Speed</span>
              <ElasticSlider
                ariaLabel="Read-aloud speed"
                startingValue={50}
                maxValue={200}
                isStepped
                stepSize={5}
                value={Math.round(voiceSpeed * 100)}
                onChange={(v) => setPrefs({ voiceSpeed: Math.round(v) / 100 })}
                formatValue={(v) => `${(v / 100).toFixed(2)}×`}
                valuePosition="top"
                leftIcon={<Turtle size={18} strokeWidth={1.75} />}
                rightIcon={<Rabbit size={18} strokeWidth={1.75} />}
                rangeColor={pal.mid}
                iconColor={pal.soft}
                radius={0}
                className="cursor-target w-full max-w-sm text-accent-soft"
              />
            </div>
          </div>
        </Card>

        <Card title="Model roles">
          <RolesEditor />
        </Card>
        </div>
      </div>
    </div>
  );
}
