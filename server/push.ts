// Web Push to installed/open Anvil clients (phone included) through the browser's push service. VAPID keys and the
// subscriptions live in ~/.omp/agent/anvil-web/push.json; payloads are encrypted end to end by web-push.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import webpush from "web-push";
import { isRec, readJson } from "../src/lib/util";
import { writeAtomic } from "./files";
import { HOME } from "./scan";

const FILE = process.env.ANVIL_PUSH_FILE ?? join(HOME, ".omp", "agent", "anvil-web", "push.json");
const MAX_SUBS = 10;

type Sub = { endpoint: string; keys: { p256dh: string; auth: string }; label: string; created: string };
type Store = { publicKey: string; privateKey: string; subs: Sub[] };

/** What the service worker shows. `open` deep-links the click: a live chat key, else its session file. */
export type PushMsg = {
  title: string;
  body: string;
  tag: string;
  kind: "done" | "failed" | "ask" | "meeting" | "calendar" | "coding";
  open?: { key?: string; file?: string; cwd?: string; view?: "meetings" | "calendar" | "home"; meet?: string };
};

let store: Store | undefined;

function load(): Store {
  if (store) return store;
  let v: unknown;
  if (existsSync(FILE)) {
    try {
      v = JSON.parse(readFileSync(FILE, "utf8"));
    } catch (e) {
      console.error(`push.json unreadable, regenerating: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // Keys present → keep them (devices stay subscribed to this VAPID identity); a bad subs list is reset.
  if (isRec(v) && typeof v.publicKey === "string" && typeof v.privateKey === "string") store = { publicKey: v.publicKey, privateKey: v.privateKey, subs: Array.isArray(v.subs) ? (v.subs as Sub[]) : [] };
  else {
    const k = webpush.generateVAPIDKeys();
    store = { publicKey: k.publicKey, privateKey: k.privateKey, subs: [] };
    save();
  }
  return store;
}

function save(): void {
  mkdirSync(dirname(FILE), { recursive: true });
  writeAtomic(FILE, JSON.stringify(store, null, 2));
}

type Send = typeof webpush.sendNotification;

/** Send to every subscribed device (or one endpoint). Expired subscriptions (404/410) are dropped. `send` is a test seam. */
export async function pushAll(msg: PushMsg, only?: string, send: Send = (...a) => webpush.sendNotification(...a)): Promise<number> {
  const s = load();
  const targets = s.subs.filter((x) => !only || x.endpoint === only);
  const body = JSON.stringify(msg);
  const urgency = msg.kind === "ask" || msg.kind === "failed" ? "high" : "normal";
  let sent = 0;
  const gone = new Set<string>();
  await Promise.all(
    targets.map((t) =>
      send(t, body, { vapidDetails: { subject: "mailto:anvil@localhost", publicKey: s.publicKey, privateKey: s.privateKey }, TTL: 86_400, urgency, timeout: 10_000, topic: msg.tag.replace(/[^\w-]/g, "").slice(0, 32) || undefined })
        .then(
          () => void sent++,
          (e: unknown) => {
            const code = isRec(e) ? e.statusCode : undefined;
            if (code === 404 || code === 410) gone.add(t.endpoint);
            else console.error(`push to ${t.label} failed: ${e instanceof Error ? e.message : String(e)}`);
          },
        ),
    ),
  );
  if (gone.size) {
    s.subs = s.subs.filter((x) => !gone.has(x.endpoint));
    save();
  }
  return sent;
}

/** Only real browser push services: an attacker-chosen endpoint would make the server POST to arbitrary hosts. */
const PUSH_HOST = /^(fcm\.googleapis\.com|[\w-]+\.push\.services\.mozilla\.com|([\w-]+\.)+notify\.windows\.com|([\w-]+\.)?push\.apple\.com)$/;

export function asSub(v: unknown): Pick<Sub, "endpoint" | "keys"> | undefined {
  if (!isRec(v) || typeof v.endpoint !== "string" || !isRec(v.keys)) return undefined;
  const { p256dh, auth } = v.keys;
  if (v.endpoint.length > 2000 || typeof p256dh !== "string" || typeof auth !== "string") return undefined;
  let u: URL;
  try {
    u = new URL(v.endpoint);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password || !PUSH_HOST.test(u.hostname)) return undefined;
  return { endpoint: v.endpoint, keys: { p256dh, auth } };
}

// ---- triggers from live chats --------------------------------------------------------------------------------------

/** What each connected browser is looking at. A chat open in a visible tab never buzzes the phone. */
const presence = new Map<object, { key?: string; visible: boolean }>();
export const setPresence = (ws: object, key: string | undefined, visible: boolean) => void presence.set(ws, { key, visible });
export const dropPresence = (ws: object) => void presence.delete(ws);
const watching = (key: string) => [...presence.values()].some((p) => p.visible && p.key === key);

const lastReply = new Map<string, string>();
const DIALOGS: Record<string, true> = { select: true, confirm: true, input: true, editor: true, ask: true };
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function text(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (isRec(b) && b.type === "text" && typeof b.text === "string" ? b.text : "")).join(" ");
}

function question(f: Record<string, unknown>): string {
  if (f.method === "ask" && Array.isArray(f.questions)) {
    const q = f.questions.find(isRec);
    return q && typeof q.question === "string" ? q.question : "The agent has a question";
  }
  return [f.title, f.message].filter((x) => typeof x === "string" && x).join(": ") || "The agent needs your answer";
}

/** Hub frame tap: finished/failed runs and approval/question dialogs become pushes. */
export function onChildFrame(key: string, f: Record<string, unknown>, chat: { title: string; cwd: string; sessionFile?: string; ephemeral?: boolean } | undefined): void {
  if (f.type === "message_end" && isRec(f.message) && f.message.role === "assistant") {
    const t = text(f.message.content).replace(/\s+/g, " ").trim();
    if (t) lastReply.set(key, t);
    return;
  }
  const ask = f.type === "extension_ui_request" && DIALOGS[String(f.method)] === true;
  const reply = f.type === "prompt_result" ? lastReply.get(key) : undefined;
  if (f.type === "prompt_result") lastReply.delete(key);
  if ((f.type !== "prompt_result" && !ask) || watching(key)) return;
  const title = chat?.title || "omp";
  const open = { key, file: chat?.sessionFile, cwd: chat?.cwd };
  if (ask) {
    void pushAll({ title, body: clip(question(f), 180), tag: `ask-${key}`, kind: "ask", open });
    return;
  }
  const failed = f.status === "error";
  const err = isRec(f.error) && typeof f.error.message === "string" ? f.error.message : "the run failed";
  void pushAll({ title, body: clip(failed ? `Failed: ${err}` : reply || "Finished", 180), tag: `run-${key}`, kind: failed ? "failed" : "done", open });
}

/** Hub exit tap: a dead chat's cached reply is never used again. */
export const forgetReply = (key: string) => void lastReply.delete(key);

/** Returns undefined for paths it does not own. */
export async function pushRoute(req: Request, url: URL): Promise<Response | undefined> {
  const p = url.pathname;
  if (!p.startsWith("/api/push/")) return undefined;
  const m = req.method;
  if (p === "/api/push/key" && m === "GET") return Response.json({ publicKey: load().publicKey });
  if (m !== "POST") return new Response("method not allowed", { status: 405 });
  const b = await readJson(req);
  const s = load();
  if (p === "/api/push/subscribe") {
    const sub = asSub(b.subscription);
    if (!sub) return new Response("subscription must be a PushSubscription JSON from a known push service", { status: 400 });
    const label = typeof b.label === "string" ? b.label.slice(0, 80) : "device";
    s.subs = [...s.subs.filter((x) => x.endpoint !== sub.endpoint), { ...sub, label, created: new Date().toISOString() }].slice(-MAX_SUBS);
    save();
    return Response.json({ devices: s.subs.length });
  }
  if (p === "/api/push/unsubscribe") {
    s.subs = s.subs.filter((x) => x.endpoint !== b.endpoint);
    save();
    return Response.json({ devices: s.subs.length });
  }
  if (p === "/api/push/test") {
    if (typeof b.endpoint !== "string") return new Response("endpoint required", { status: 400 });
    const sent = await pushAll({ title: "Anvil", body: "Notifications work on this device.", tag: "test", kind: "done" }, b.endpoint);
    return sent ? Response.json({ sent }) : new Response("this device is not subscribed (or the push service refused it)", { status: 404 });
  }
  return new Response("not found", { status: 404 });
}
