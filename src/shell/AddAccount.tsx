// Add an Anthropic account via the server-driven `omp login anthropic`. On this computer the browser callback finishes
// the login; from another device the user pastes the final redirect URL or code, which is never echoed or stored.
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { errText } from "../lib/util";
import type { LoginStart } from "../lib/protocol";
import { Modal } from "../library/Panels";

const POLL_MS = 1500;

export function AddAccount({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [login, setLogin] = useState<LoginStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState("");
  const [paste, setPaste] = useState("");
  const [sent, setSent] = useState(false);
  const id = useRef<string | null>(null);
  const finished = useRef(false);

  const start = () => {
    setStarting(true);
    setErr("");
    api.login
      .start()
      .then((l) => ((id.current = l.id), setLogin(l)))
      .catch((e: unknown) => setErr(errText(e)))
      .finally(() => setStarting(false));
  };

  useEffect(() => {
    if (!login) return;
    const t = setInterval(() => {
      api.login
        .status(login.id)
        .then((s) => {
          if (finished.current || s.state === "waiting") return;
          finished.current = true;
          if (s.state === "done") {
            toast({ title: "Account added", tone: "success" });
            onDone();
          } else {
            setErr(s.message || "Login failed");
            setLogin(null);
            id.current = null;
            finished.current = false;
          }
        })
        .catch((e: unknown) => setErr(errText(e)));
    }, POLL_MS);
    return () => clearInterval(t);
  }, [login]);

  const close = () => {
    if (id.current && !finished.current) void api.login.cancel(id.current).catch(() => undefined);
    onClose();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!login || !paste.trim()) return;
    setErr("");
    api.login
      .code(login.id, paste.trim())
      .then(() => (setSent(true), setPaste("")))
      .catch((er: unknown) => setErr(errText(er)));
  };

  return (
    <Modal title="Add Anthropic account" onClose={close}>
      <div className="flex flex-col gap-4">
        {!login ? (
          <>
            <p className="t-body m-0">Sign in to another Claude account. omp stores it next to the others and rotates between them.</p>
            <button type="button" className="cta cursor-target h-9 self-start px-4 pointer-coarse:h-11" disabled={starting} onClick={start}>
              {starting ? "Starting…" : "Start"}
            </button>
          </>
        ) : (
          <>
            <ol className="t-body m-0 flex list-decimal flex-col gap-2 pl-5">
              <li>
                <button type="button" className="cta cursor-target h-9 px-4 pointer-coarse:h-11" onClick={() => window.open(login.url, "_blank", "noopener")}>
                  Open sign-in
                </button>
              </li>
              <li className="t-meta">On this computer the login finishes by itself once you approve it in the browser.</li>
              <li className="t-meta">On another device (a phone over Tailscale) the final page cannot load. Copy its address, or the code shown, and paste it below.</li>
            </ol>
            <form onSubmit={submit} className="flex flex-col gap-2">
              <label htmlFor="login-code" className="eyebrow">
                Redirect URL or code
              </label>
              <div className="flex gap-2">
                <input
                  id="login-code"
                  type="password"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={paste}
                  maxLength={4000}
                  onChange={(e) => setPaste(e.target.value)}
                  className="field cursor-target min-w-0 flex-1 text-[16px] sm:text-sm pointer-coarse:h-11"
                />
                <button type="submit" className="ghost cursor-target h-9 px-4 pointer-coarse:h-11" disabled={!paste.trim()}>
                  Submit
                </button>
              </div>
            </form>
            <p role="status" className="t-meta m-0">
              {sent ? "Sent. Waiting for omp to confirm…" : "Waiting for sign-in…"}
            </p>
          </>
        )}
        {err ? (
          <p role="alert" className="t-meta m-0 break-words text-err">
            {err}
          </p>
        ) : null}
        <button type="button" className="ghost cursor-target h-9 self-end px-4 pointer-coarse:h-11" onClick={close}>
          {login ? "Cancel login" : "Close"}
        </button>
      </div>
    </Modal>
  );
}
