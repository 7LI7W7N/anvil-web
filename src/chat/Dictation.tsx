// Composer dictation: VoicePill drives a MediaRecorder; the clip goes to /api/transcribe and the text lands in the draft.
import { Loader2 } from "lucide-react";
import { useRef, useState, type CSSProperties } from "react";
import VoicePill, { type VoicePillProps } from "../components/reactbits/VoicePill/VoicePill";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";
import { usePalette } from "../shell/colors";

type Take = { rec: MediaRecorder; stream: MediaStream; chunks: Blob[] };
const MIN_MS = 400;

export function Dictation({ onText, background }: { onText: (text: string) => void; background: string }) {
  const pal = usePalette();
  const [busy, setBusy] = useState(false);
  const take = useRef<Promise<Take> | null>(null);

  const transcribe = async (blob: Blob, retry: boolean) => {
    setBusy(true);
    try {
      const { text } = await api.transcribe(blob);
      if (text.trim()) onText(text.trim());
      else toast({ title: "No speech heard", tone: "info" });
    } catch (e) {
      // The server answers 503 with its own message while the model loads; keep the clip so one retry costs nothing.
      toast({ title: errText(e), tone: "error", duration: 0, action: retry ? undefined : { label: "Retry", run: () => void transcribe(blob, true) } });
    } finally {
      setBusy(false);
    }
  };

  const onStart: VoicePillProps["onStart"] = () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast({
        title: window.isSecureContext ? "This browser cannot record audio" : "Microphone needs a secure context",
        description: window.isSecureContext ? undefined : "Open Anvil on localhost or the Tailscale https URL.",
        tone: "error",
      });
      return;
    }
    take.current = navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = e => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.start();
      return { rec, stream, chunks };
    });
    take.current.catch(() => undefined); // reported once, from onStop
  };

  const onStop: VoicePillProps["onStop"] = ({ reason, duration }) => {
    const pending = take.current;
    take.current = null;
    if (!pending) return;
    void (async () => {
      let t: Take;
      try {
        t = await pending;
      } catch (e) {
        if (reason !== "unmount") toast({ title: "Microphone unavailable", description: errText(e), tone: "error" });
        return;
      }
      const { promise: clip, resolve } = Promise.withResolvers<Blob>();
      t.rec.onstop = () => resolve(new Blob(t.chunks, { type: t.rec.mimeType }));
      if (t.rec.state === "inactive") resolve(new Blob(t.chunks, { type: t.rec.mimeType }));
      else t.rec.stop();
      const blob = await clip;
      t.stream.getTracks().forEach(tr => tr.stop());
      if (reason === "cancel" || reason === "unmount" || reason === "mic-denied" || duration < MIN_MS || !blob.size) return;
      await transcribe(blob, false);
    })();
  };

  return (
    <div className="flex items-center gap-2" style={{ "--vp-cancel": 0, "--vp-border": "var(--color-line)" } as CSSProperties /* VoicePill reads --vp-cancel before its first slide; unset means the Cancel hint shows while idle */}>
      {busy ? (
        <span role="status" className="flex items-center gap-1.5 bg-bg px-1.5 font-mono text-[11px] text-accent-soft">
          <Loader2 size={12} className="animate-spin" aria-hidden="true" />
          Transcribing…
        </span>
      ) : null}
      <VoicePill
        ariaLabel="Dictate"
        size={32}
        shape="square"
        mode="auto"
        reactive={navigator.mediaDevices ? "mic" : "simulated"}
        disabled={busy}
        accentColor={pal.soft}
        iconColor={pal.dim}
        background={background}
        onStart={onStart}
        onStop={onStop}
      />
    </div>
  );
}
