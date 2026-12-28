// MCP tools that let an omp agent drive Anvil chats through the same Hub calls the WebSocket path uses.
import { isAbsolute } from "node:path";
import { str } from "../src/lib/util";
import { isDir } from "./files";
import type { Hub } from "./rpc";
import type { Tool } from "./mcp-tools";

const MAX_PROMPT = 20_000;
const MAX_REPLY = 8000;
const COST = "Spends model tokens; omp asks the user before each call.";

function text(args: Record<string, unknown>, name: string): string {
  const v = str(args[name]);
  if (!v || v.length > MAX_PROMPT) throw new Error(`${name} must be a string of 1..${MAX_PROMPT} chars`);
  return v;
}

export function chatTools(hub: Hub): Tool[] {
  const chat = (args: Record<string, unknown>) => {
    const child = hub.get(str(args.key) ?? "");
    if (!child) throw new Error("chat not found");
    return child;
  };
  return [
    {
      name: "start_chat",
      description: `Open a new Anvil chat in cwd and send it a first prompt. Returns the chat key without waiting for the reply; use read_reply later. ${COST}`,
      inputSchema: {
        type: "object",
        properties: {
          cwd: { type: "string", description: "Absolute path of an existing directory" },
          prompt: { type: "string", minLength: 1, maxLength: MAX_PROMPT },
          model: { type: "string", description: "Model role or selector; default if omitted" },
        },
        required: ["cwd", "prompt"],
      },
      async run(args) {
        const cwd = str(args.cwd);
        if (!cwd || !isAbsolute(cwd) || !isDir(cwd)) throw new Error("cwd must be an existing absolute directory");
        const prompt = text(args, "prompt");
        const model = args.model === undefined ? undefined : str(args.model);
        if (args.model !== undefined && !model) throw new Error("model must be a non-empty string");
        const child = hub.spawn(cwd, undefined, { model });
        await child.start();
        // ponytail: prompt response may only arrive at turn end, so wait 3 s for an early rejection, then return
        const r = await Promise.race([child.command({ type: "prompt", message: prompt }), Bun.sleep(3000)]);
        if (r && !r.ok) {
          void child.close();
          throw new Error(r.error ?? "prompt failed");
        }
        return { key: child.key, title: child.title, cwd };
      },
    },
    {
      name: "send_prompt",
      description: `Send a follow-up prompt to an existing Anvil chat that is idle. Refused while the chat is running. ${COST}`,
      inputSchema: {
        type: "object",
        properties: { key: { type: "string" }, message: { type: "string", minLength: 1, maxLength: MAX_PROMPT } },
        required: ["key", "message"],
      },
      async run(args) {
        const child = chat(args);
        const message = text(args, "message");
        if (child.status !== "idle") throw new Error("chat is busy; wait for it to finish");
        const r = await Promise.race([child.command({ type: "prompt", message }), Bun.sleep(3000)]);
        if (r && !r.ok) throw new Error(r.error ?? "prompt failed");
        return { ok: true };
      },
    },
    {
      name: "read_reply",
      description: `Read the last assistant message of an Anvil chat and whether it is still running. ${COST}`,
      inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
      readOnly: true,
      async run(args) {
        const child = chat(args);
        const r = await child.request({ type: "get_last_assistant_text" });
        if (!r.ok) throw new Error(r.error ?? "read failed");
        const d = r.data as { text?: unknown } | null;
        const full = typeof d?.text === "string" ? d.text : "";
        const text = full.length > MAX_REPLY ? `${full.slice(0, MAX_REPLY)}\n[truncated, ${full.length} chars total]` : full;
        return { status: child.status === "idle" ? "idle" : "running", text };
      },
    },
  ];
}
