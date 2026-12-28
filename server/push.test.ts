import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ANVIL_PUSH_FILE = join(tmpdir(), `anvil-push-test-${process.pid}.json`);
// Dynamic: ANVIL_PUSH_FILE must be set before push.ts reads it, so the user's real push.json is never touched.
const { asSub, pushAll, pushRoute } = await import("./push");

const keys = { p256dh: "p", auth: "a" };
const sub = (endpoint: string) => asSub({ endpoint, keys });

test("endpoint host allow-list", () => {
  expect(sub("https://fcm.googleapis.com/fcm/send/abc")).toBeDefined();
  expect(sub("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBeDefined();
  expect(sub("https://wns2-par02p.notify.windows.com/w/?token=x")).toBeDefined();
  expect(sub("https://web.push.apple.com/abc")).toBeDefined();
  expect(sub("https://attacker.example/push")).toBeUndefined();
  expect(sub("https://fcm.googleapis.com.attacker.example/x")).toBeUndefined();
  expect(sub("https://fcm.googleapis.com@attacker.example/x")).toBeUndefined();
  expect(sub("http://fcm.googleapis.com/fcm/send/abc")).toBeUndefined();
});

const post = (path: string, body: unknown) => pushRoute(new Request(`http://x${path}`, { method: "POST", body: JSON.stringify(body) }), new URL(`http://x${path}`)) as Promise<Response>;
const subscribe = (endpoint: string) => post("/api/push/subscribe", { subscription: { endpoint, keys } });

test("subscribe rejects foreign hosts and keeps the newest 10", async () => {
  expect((await subscribe("https://attacker.example/x")).status).toBe(400);
  let devices = 0;
  for (let i = 0; i < 12; i++) devices = ((await (await subscribe(`https://fcm.googleapis.com/fcm/send/${i}`)).json()) as { devices: number }).devices;
  expect(devices).toBe(10);
});

test("404/410 prune the subscription, other errors keep it", async () => {
  const seen: string[] = [];
  const send = (async (t: { endpoint: string }) => {
    seen.push(t.endpoint);
    if (t.endpoint.endsWith("/11")) throw { statusCode: 410 };
    if (t.endpoint.endsWith("/10")) throw { statusCode: 404 };
    if (t.endpoint.endsWith("/9")) throw new Error("boom");
    return {} as never;
  }) as unknown as Parameters<typeof pushAll>[2];
  const msg = { title: "t", body: "b", tag: "t", kind: "done" } as const;
  expect(await pushAll(msg, undefined, send)).toBe(7); // 2..8 delivered
  expect(seen).toHaveLength(10);
  seen.length = 0;
  await pushAll(msg, undefined, send);
  expect(seen).toHaveLength(8); // 10 and 11 gone, 9 kept
});
