import { expect, test } from "bun:test";
import { arrange } from "./order";

const ids = (xs: { id: string }[]) => xs.map(x => x.id).join("");
const list = ["a", "b", "c", "d"].map(id => ({ id }));

test("ordered first, rest keep order", () => expect(ids(arrange(list, ["c", "a"]))).toBe("cabd"));
test("unknown ids ignored", () => expect(ids(arrange(list, ["x", "d"]))).toBe("dabc"));
test("no order = unchanged", () => expect(ids(arrange(list, undefined))).toBe("abcd"));
