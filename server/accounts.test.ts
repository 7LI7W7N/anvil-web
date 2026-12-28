import { expect, test } from "bun:test";
import { parseLogin } from "./accounts";

const OUT = [
  "Open this URL in your browser:",
  "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz",
  "",
  "Local shortcut (this machine only): http://localhost:41234/launch",
  "Complete login in your browser. If the browser cannot reach this machine, paste the final redirect URL or authorization code when prompted.",
  "Waiting for browser authentication...",
].join("\n");

test("parses URL and local shortcut", () => {
  expect(parseLogin(OUT)).toEqual({ url: "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz", local: "http://localhost:41234/launch" });
});

test("handles ANSI and partial output", () => {
  expect(parseLogin("\x1b[1mOpen\x1b[0m\nhttps://claude.ai/oauth/authorize?a=1\n")).toEqual({ url: "https://claude.ai/oauth/authorize?a=1" });
  expect(parseLogin("Open this URL in your browser:\n")).toEqual({});
});
