// This device's Web Push subscription. The service worker (public/sw.js) shows the notifications.

const ready = () => navigator.serviceWorker.ready;

export const pushSupported = () => typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function currentSubscription(): Promise<PushSubscription | null> {
  return pushSupported() ? (await ready()).pushManager.getSubscription() : null;
}

async function post(path: string, body: unknown): Promise<Response> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.text()) || `${path}: ${res.status}`);
  return res;
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (b64url + "=".repeat((4 - (b64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** Ask permission (must run from a tap), subscribe with the server's VAPID key, and register the device. */
export async function enablePush(): Promise<PushSubscription> {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for this site. Allow them in the browser's site settings.");
  const { publicKey } = (await (await fetch("/api/push/key")).json()) as { publicKey: string };
  const reg = await ready();
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const label = /Android/.test(navigator.userAgent) ? "Android" : /iPhone|iPad/.test(navigator.userAgent) ? "iPhone" : "Desktop";
  await post("/api/push/subscribe", { subscription: sub.toJSON(), label });
  return sub;
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await post("/api/push/unsubscribe", { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

export const testPush = (sub: PushSubscription) => post("/api/push/test", { endpoint: sub.endpoint });
