import type { AccountState, Block, Expiring, HistoryEntry, Plan, Stats } from "../src/coding/types";

const H = 3_600_000;
const SLOT = 1_800_000;
const FIVE_MIN = 300_000;
const half = (x: number) => Math.round(x * 2) / 2;
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

function series(entries: HistoryEntry[], limitId: string): Map<string, HistoryEntry[]> {
  const out = new Map<string, HistoryEntry[]>();
  for (const e of entries) if (e.limitId === limitId) out.set(e.email, [...(out.get(e.email) ?? []), e]);
  for (const v of out.values()) v.sort((a, b) => a.recordedAt - b.recordedAt);
  return out;
}

export function stats(entries: HistoryEntry[], now: number): Stats {
  const five = series(entries, "anthropic:5h");
  const week = series(entries, "anthropic:7d");

  const rates: number[] = [];
  const hourDays: Set<string>[] = Array.from({ length: 24 }, () => new Set());
  for (const v of five.values()) {
    for (let i = 1; i < v.length; i++) {
      const a = v[i - 1]!;
      const b = v[i]!;
      const rise = (b.usedFraction - a.usedFraction) * 100;
      const gap = (b.recordedAt - a.recordedAt) / H;
      if (rise <= 0 || gap <= 0) continue;
      hourDays[new Date(a.recordedAt).getHours()]!.add(dayKey(a.recordedAt));
      if (a.resetsAt !== undefined && a.resetsAt === b.resetsAt && gap <= 2) rates.push(rise / gap);
    }
  }

  let rise5 = 0;
  let rise7 = 0;
  for (const [email, v] of five) {
    const w = new Map((week.get(email) ?? []).map((e) => [e.recordedAt, e.usedFraction]));
    const both = v.flatMap((e) => (w.has(e.recordedAt) ? [{ f: e.usedFraction, w: w.get(e.recordedAt)! }] : []));
    for (let i = 1; i < both.length; i++) {
      const d5 = both[i]!.f - both[i - 1]!.f;
      const d7 = both[i]!.w - both[i - 1]!.w;
      if (d5 > 0 && d7 > 0) {
        rise5 += d5;
        rise7 += d7;
      }
    }
  }

  const days = new Set(entries.map((e) => dayKey(e.recordedAt))).size;
  const waste: Record<string, number> = {};
  for (const [email, v] of week) {
    const past = v.flatMap((e) => (e.resetsAt !== undefined && e.resetsAt < now ? [e.resetsAt] : []));
    if (!past.length) continue;
    const last = Math.max(...past);
    waste[email] = 100 - 100 * Math.max(...v.filter((e) => e.resetsAt === last).map((e) => e.usedFraction));
  }

  return {
    burnPerHour: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : 35,
    weekPerFive: rise5 > 0 ? (100 * rise7) / rise5 : 15,
    activeHours: hourDays.map((s) => (days ? s.size / days : 0.5)),
    waste,
  };
}

const usable = (a: AccountState) => a.fiveUsed < 85 && a.weekUsed < 98;
const local = (email: string) => email.split("@")[0]!;
type Span = { start: number; end: number };

function subtract(free: Span[], cut: Span): Span[] {
  return free.flatMap((s) => {
    if (cut.end <= s.start || cut.start >= s.end) return [s];
    return [
      ...(cut.start > s.start ? [{ start: s.start, end: cut.start }] : []),
      ...(cut.end < s.end ? [{ start: cut.end, end: s.end }] : []),
    ];
  });
}

/** `pins` are blocks the user placed by hand: they come back unchanged (flagged `pinned`) and the rest is planned around them. */
export function plan(accounts: AccountState[], st: Stats, meetings: Span[], now: number, pins: Block[] = []): Plan {
  const kept: Block[] = pins.filter((p) => p.end > now).map((p) => ({ ...p, pinned: true }));
  const busy: Span[] = [...meetings, ...kept];
  // The 5h window a pinned block opens on its account: no planned block of that account may start inside it.
  const pinWindows = kept.map((p) => ({ email: p.email, start: p.start, end: Math.max(p.end, p.start + 5 * H) }));
  const cap = Math.max(2, 6 - kept.length);
  const burn = st.burnPerHour;
  const weekPerHour = (st.weekPerFive * burn) / 100;
  const weekLeftH = (a: AccountState) => (100 - a.weekUsed) / weekPerHour;
  const usableNow = accounts.filter(usable).map((a) => a.email);

  const midnight = new Date(now).setHours(24, 0, 0, 0);
  const fiveH = (a: AccountState) =>
    (100 - a.fiveUsed) / burn + Math.floor(Math.max(0, midnight - (a.fiveResetsAt ?? midnight)) / (5 * H)) * (100 / burn);
  const budgetHours = half(
    accounts.filter((a) => a.weekUsed < 98).reduce((sum, a) => sum + Math.min(weekLeftH(a), fiveH(a)), 0),
  );

  let resumeAt: number | null = null;
  if (!usableNow.length) {
    const times = accounts.flatMap((a) => {
      const t = a.weekUsed < 98 ? a.fiveResetsAt : a.weekResetsAt;
      return t === null ? [] : [t];
    });
    resumeAt = times.length ? Math.min(...times) : null;
  }

  const expiring: Expiring[] = accounts
    .filter((a) => a.weekResetsAt !== null && a.weekResetsAt > now && a.weekResetsAt - now <= 24 * H && 100 - a.weekUsed >= 10)
    .map((a) => ({
      email: a.email,
      resetsAt: a.weekResetsAt!,
      leftPct: 100 - a.weekUsed,
      hours: half(Math.min(weekLeftH(a), (a.weekResetsAt! - now) / H)),
    }))
    .sort((a, b) => a.resetsAt - b.resetsAt);

  const urgency = (a: AccountState) =>
    a.weekUsed >= 98 ? 0 : a.weekResetsAt === null ? 0.01 : (100 - a.weekUsed) / Math.max(1, (a.weekResetsAt - now) / H);
  const ranked = [...accounts].sort((a, b) => urgency(b) - urgency(a) || a.email.localeCompare(b.email));
  const priority: Record<string, number> = {};
  ranked.forEach((a, i) => (priority[a.email] = Math.max(1, 60 - 10 * i)));

  // Open spans over the next 24 h.
  // ponytail: median split of activeHours picks the busier half of the day; a learned daily profile can replace it.
  const sorted = [...st.activeHours].sort((a, b) => a - b);
  const threshold = Math.max(0.1, ((sorted[11] ?? 0) + (sorted[12] ?? 0)) / 2);
  const first = Math.ceil(now / SLOT) * SLOT;
  const spans: Span[] = [];
  for (let s = first; s < now + 24 * H; s += SLOT) {
    const open =
      (st.activeHours[new Date(s).getHours()] ?? 0) >= threshold && !busy.some((m) => m.start < s + SLOT && m.end > s);
    if (!open) continue;
    const last = spans[spans.length - 1];
    if (last && last.end === s) last.end = s + SLOT;
    else spans.push({ start: s, end: s + SLOT });
  }

  // ponytail: greedy per span in time order, blocks back to back; not an optimal packing.
  const windowEnd = new Map<string, number>();
  const usedWeekH = new Map<string, number>();
  for (const p of kept) usedWeekH.set(p.email, (usedWeekH.get(p.email) ?? 0) + (p.end - p.start) / H);
  const blocks: Block[] = [];
  let free = spans;
  for (const sp of spans) {
    let cur = sp.start;
    while (cur < sp.end && blocks.length < cap) {
      const s = Math.ceil(cur / FIVE_MIN) * FIVE_MIN;
      let placed = false;
      for (const a of ranked) {
        const w = windowEnd.get(a.email);
        if (w !== undefined && s < w) continue;
        if (pinWindows.some((p) => p.email === a.email && s >= p.start && s < p.end)) continue;
        const five = w !== undefined || (a.fiveResetsAt !== null && s >= a.fiveResetsAt) ? 0 : a.fiveUsed;
        const left = weekLeftH(a) - (usedWeekH.get(a.email) ?? 0);
        if (five >= 85 || a.weekUsed >= 98 || left <= 0.5) continue;
        const end = Math.floor((s + Math.min((sp.end - s) / H, (100 - five) / burn, left) * H) / FIVE_MIN) * FIVE_MIN;
        const hours = (end - s) / H;
        if (hours < 0.75) continue;
        const model = a.weekUsed <= 60 ? "Opus" : "Sonnet";
        const prev = blocks.find((b) => b.kind === "fresh" && b.email === a.email && b.end === s);
        if (prev) prev.end = end;
        else blocks.push({ email: a.email, start: s, end, model, kind: "fresh", title: `Code · ${local(a.email)} · ${model}` });
        windowEnd.set(a.email, a.fiveResetsAt !== null && s < a.fiveResetsAt ? a.fiveResetsAt : s + 5 * H);
        usedWeekH.set(a.email, (usedWeekH.get(a.email) ?? 0) + hours);
        free = subtract(free, { start: s, end });
        cur = end;
        placed = true;
        break;
      }
      if (placed) continue;
      const resets = [
        ...accounts.flatMap((a) => {
          const t = windowEnd.get(a.email) ?? a.fiveResetsAt;
          return t !== null ? [t] : [];
        }),
        ...pinWindows.map((p) => p.end),
      ].filter((t) => t > cur && t < sp.end);
      if (!resets.length) break;
      cur = Math.min(...resets);
    }
  }

  for (const e of expiring) {
    if (e.hours < 1 || [...blocks, ...kept].some((b) => b.email === e.email && b.start < e.resetsAt)) continue;
    const slot = free.find((f) => Math.min(f.end, e.resetsAt) - f.start >= 0.75 * H);
    if (!slot) continue;
    const end = Math.floor(Math.min(slot.end, e.resetsAt, slot.start + e.hours * H) / FIVE_MIN) * FIVE_MIN;
    if (end - slot.start < 0.75 * H) continue;
    blocks.push({
      email: e.email,
      start: slot.start,
      end,
      model: "Sonnet",
      kind: "burn",
      title: `Leftover · ${local(e.email)} · ${Math.round(e.leftPct)}% left`,
    });
    free = subtract(free, { start: slot.start, end });
  }
  blocks.sort((a, b) => a.start - b.start);

  return { at: now, budgetHours, usableNow, resumeAt, expiring, priority, blocks: [...blocks.slice(0, cap), ...kept].sort((a, b) => a.start - b.start), waste: st.waste };
}
