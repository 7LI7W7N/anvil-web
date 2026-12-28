import { expect, test } from "bun:test";
import type { Msg } from "../chat/model";
import { branchUsers, findUser } from "./entries";

const u = (id: string, parentId: string | null, text: string) => ({ type: "message", id, parentId, message: { role: "user", content: text } });
const a = (id: string, parentId: string) => ({ type: "message", id, parentId, message: { role: "assistant", content: [] } });

// u1 → a1 → u2 → a2 (abandoned) ; a1 → u3 (same text as u2) → a3 → a4 = leaf
const entries = [u("u1", null, "one"), a("a1", "u1"), u("u2", "a1", "again"), a("a2", "u2"), u("u3", "a1", "again"), a("a3", "u3"), a("a4", "a3"), { type: "model_change", id: "m", parentId: "a4" }];
const user = (text: string): Msg => ({ role: "user", content: [{ type: "text", text }] });
const asst: Msg = { role: "assistant", content: [] };

test("branchUsers follows the leaf, skipping abandoned branches, and finds each turn's last entry", () => {
  expect(branchUsers(entries, "a4").map(b => [b.entryId, b.turnEnd])).toEqual([["u1", "a1"], ["u3", "a4"]]);
  expect(branchUsers(entries, null)).toEqual([]);
});

test("findUser aligns from the newest end and rejects mismatches", () => {
  const branch = branchUsers(entries, "a4");
  const msgs = [user("one"), asst, user("again"), asst];
  expect(findUser(msgs, 2, branch).entryId).toBe("u3");
  expect(findUser(msgs, 0, branch).entryId).toBe("u1");
  expect(findUser([user("again"), asst], 0, branch).entryId).toBe("u3"); // compacted transcript
  expect(() => findUser([user("other"), asst], 0, branch)).toThrow();
});
