import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Child, IDLE_COMPACT_MIN_TOKENS, type ChildEvents } from "./rpc";

// Fake `omp --mode rpc-ui`: answers the handshake, reports FAKE_TOKENS of context, and echoes a notice per `compact`.
const FAKE = `
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
out({ type: "ready", protocolVersion: 1, supportedProtocolVersions: [1, 2] });
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const c = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    const ok = (data) => out({ type: "response", id: c.id, success: true, data });
    if (c.type === "get_state") ok({ isStreaming: false, isCompacting: false, isSettled: true, contextUsage: { tokens: Number(process.env.FAKE_TOKENS) } });
    else if (c.type === "compact") {
      out({ type: "manual_compaction_start" });
      out({ type: "notice", text: "compact" });
      ok({});
      out({ type: "manual_compaction_end" });
      out({ type: "session_settled" });
    } else if (c.type === "prompt") {
      ok({});
      out({ type: "agent_start" });
      out({ type: "agent_end", isTerminal: true });
    } else ok({});
  }
});
process.stdin.on("end", () => process.exit(0));
`;

const dir = mkdtempSync(join(tmpdir(), "fake-omp-"));
const savedPath = process.env.PATH;
beforeAll(() => {
  writeFileSync(join(dir, "fake.js"), FAKE);
  if (process.platform === "win32") writeFileSync(join(dir, "omp.cmd"), `@"${process.execPath}" "${join(dir, "fake.js")}"\r\n`);
  else {
    writeFileSync(join(dir, "omp"), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "fake.js")}"\n`, { mode: 0o755 });
  }
  process.env.PATH = `${dir}${process.platform === "win32" ? ";" : ":"}${savedPath}`;
});
afterAll(() => {
  process.env.PATH = savedPath;
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DELAY = 150;

async function spawn(tokens: number, ephemeral = false) {
  process.env.FAKE_TOKENS = String(tokens);
  const compacts = { n: 0 };
  const ev: ChildEvents = {
    onFrame: (_k, f) => void (f.type === "notice" && f.text === "compact" && compacts.n++),
    onChange() {},
    onExit() {},
  };
  const child = new Child(dir, undefined, { ephemeral }, ev);
  child.idleCompactMs = DELAY;
  await child.start();
  return { child, compacts };
}

const turn = (child: Child) => child.command({ type: "prompt", message: "hi" });

test("a finished turn on a big context compacts once, and its own settle does not re-arm", async () => {
  const { child, compacts } = await spawn(IDLE_COMPACT_MIN_TOKENS);
  await turn(child);
  await sleep(DELAY * 2);
  expect(compacts.n).toBe(1);
  await sleep(DELAY * 3);
  expect(compacts.n).toBe(1);
  expect(child.status).toBe("idle");
  await child.close();
});

test("a chat opened without a turn never compacts: its cache is cold", async () => {
  const { child, compacts } = await spawn(IDLE_COMPACT_MIN_TOKENS);
  await sleep(DELAY * 3);
  expect(compacts.n).toBe(0);
  await child.close();
});

test("small context: no compact", async () => {
  const { child, compacts } = await spawn(IDLE_COMPACT_MIN_TOKENS - 1);
  await turn(child);
  await sleep(DELAY * 3);
  expect(compacts.n).toBe(0);
  await child.close();
});

test("a new turn before the timer cancels it, then re-arms on the next idle", async () => {
  const { child, compacts } = await spawn(IDLE_COMPACT_MIN_TOKENS);
  await turn(child);
  await sleep(DELAY / 2);
  await turn(child);
  await sleep(DELAY * 0.7); // past the first deadline, before the re-armed one
  expect(compacts.n).toBe(0);
  await sleep(DELAY * 2);
  expect(compacts.n).toBe(1);
  await child.close();
});

test("ephemeral child never compacts", async () => {
  const { child, compacts } = await spawn(IDLE_COMPACT_MIN_TOKENS, true);
  await turn(child);
  await sleep(DELAY * 3);
  expect(compacts.n).toBe(0);
  await child.close();
});
