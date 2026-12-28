// Coding windows: shapes shared by server/planner.ts (pure), server/coding.ts (runtime) and the Home card.
// Times are epoch ms; "local" means the server's own time zone.

/** One Anthropic account from `omp usage`: used % (0..100) and reset time of its 5h and 7d windows. */
export type AccountState = { email: string; fiveUsed: number; fiveResetsAt: number | null; weekUsed: number; weekResetsAt: number | null };

/** One `omp usage --history --json` entry (only the fields the planner reads). */
export type HistoryEntry = { recordedAt: number; email: string; limitId: string; usedFraction: number; resetsAt?: number };

/** Learned from history by `stats()`. */
export type Stats = {
  /** 5h-window % burned per active hour. */
  burnPerHour: number;
  /** Weekly % one full 5h window costs. */
  weekPerFive: number;
  /** 24 values, local hour of day: share of days with activity in that hour (0..1). */
  activeHours: number[];
  /** email -> weekly % left unused at that account's last weekly reset. */
  waste: Record<string, number>;
};

export type Block = {
  email: string;
  start: number;
  end: number;
  model: "Opus" | "Sonnet";
  kind: "fresh" | "burn";
  title: string;
  /** The user moved or resized it: the planner plans around it and sync never moves it. */
  pinned?: boolean;
  /** Google Calendar event id; set on pinned blocks. */
  eventId?: string;
};
/** A pinned block as stored on disk. `at` is when the user last placed it (epoch ms). */
export type Pin = Block & { pinned: true; eventId: string; at: number };
/** Body of POST /api/coding/pin: place (create or move) a coding block and pin it. Without `eventId` the block is created on the calendar. */
export type PinRequest = { eventId?: string; title: string; start: number; end: number; email?: string; model?: Block["model"]; kind?: Block["kind"] };
export type Expiring = { email: string; resetsAt: number; leftPct: number; hours: number };

/** `plan(accounts, stats, meetings, now)` output. */
export type Plan = {
  at: number;
  /** Coding hours left until local midnight across all accounts. */
  budgetHours: number;
  /** Accounts with room right now (5h < 85% and weekly < 98%). */
  usableNow: string[];
  /** When `usableNow` is empty: the earliest time an account refills; else null. */
  resumeAt: number | null;
  /** Weekly leftover that resets within 24 h. */
  expiring: Expiring[];
  /** email -> priority for omp's `auth.accountPolicies` (higher is used first). */
  priority: Record<string, number>;
  /** Suggested coding blocks for the next 24 h: at most 6 planned ones plus every pinned block still ahead. */
  blocks: Block[];
  waste: Record<string, number>;
};

/** `pinned`: event ids of every pinned block, past ones included. */
export type CodingStatus = { plan: Plan | null; calendar: "ok" | "signed-out" | "error"; message?: string; lastSync: number | null; pinned: string[] };
