import { expect, test } from "bun:test";
import { parseUsage } from "./cli";

// Trimmed from real `omp usage --provider anthropic --json --redact` output (omp 18.12.6).
const sample = {
  generatedAt: 1793120000000,
  reports: [
    {
      provider: "anthropic",
      fetchedAt: 1793120001000,
      metadata: { accountId: "2a*", email: "7l*", orgName: "7l*'*" },
      limits: [
        { id: "anthropic:5h", label: "Claude 5 Hour", window: { id: "5h", label: "5 Hour", resetsAt: 1793131199583 }, amount: { used: 96, usedFraction: 0.96, unit: "percent" }, status: "warning" },
        { id: "anthropic:7d", label: "Claude 7 Day", window: { id: "7d", label: "7 Day" }, amount: { used: 26, unit: "percent" }, status: "ok" },
      ],
    },
    { provider: "openai", fetchedAt: 1, metadata: {}, limits: [] },
  ],
  accountsWithoutUsage: [
    { provider: "anthropic", email: "mu*", orgName: "mu*'*" },
    { provider: "anthropic", email: "7l*" }, // already reported above: not listed twice
  ],
  capacity: { anthropic: [{ window: "5h", accounts: 4, usedAccounts: 3.06, remainingAccounts: 0.94 }] },
};

test("parseUsage keeps the provider's accounts, percents, resets and pool", () => {
  const u = parseUsage(sample, "anthropic");
  expect(u.accounts).toHaveLength(2);
  expect(u.accounts[1]).toEqual({ email: "mu*", org: "mu*'*", windows: [] });
  expect(u.accounts[0]).toEqual({
    email: "7l*",
    org: "7l*'*",
    windows: [
      { id: "5h", label: "5 Hour", usedPct: 96, resetsAt: 1793131199583, status: "warning" },
      { id: "7d", label: "7 Day", usedPct: 26, resetsAt: null, status: "ok" },
    ],
  });
  expect(u.pool).toEqual([{ window: "5h", accounts: 4, remaining: 0.94 }]);
  expect(u.fetchedAt).toBe(1793120001000);
});

test("parseUsage tolerates missing fields", () => {
  expect(parseUsage({}, "anthropic")).toEqual({ provider: "anthropic", fetchedAt: expect.any(Number), accounts: [], pool: [] });
});
