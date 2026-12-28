import { expect, test } from "bun:test";
import { chunks, toSpeech } from "./speech";

test("toSpeech drops code, tables, images and URLs and strips markdown markers", () => {
  const md = [
    "## Plan",
    "The **fix** is in `server/meetings.ts`, see [the docs](https://x.y/z).",
    "- First *item*",
    "1. snake_case_name stays",
    "```ts",
    "const x = 1;",
    "```",
    "| a | b |",
    "|---|---|",
    "![diagram](a.png)",
    "> Quoted.",
    "---",
    "Unclosed fence follows",
    "```",
    "never read",
  ].join("\n");
  expect(toSpeech(md)).toBe("Plan.\nThe fix is in server/meetings.ts, see the docs.\nFirst item\nsnake_case_name stays\n\nQuoted.\nUnclosed fence follows");
});

test("chunks packs sentences up to the limit and never splits a sentence", () => {
  expect(chunks("One. Two two. Three three three.\nNext para.", 14)).toEqual(["One. Two two.", "Three three three.", "Next para."]);
});
