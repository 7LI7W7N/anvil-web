import { expect, test } from "bun:test";
import { groupByDay } from "../src/calendar/lib";
import type { Slim } from "../src/calendar/types";
import { approvalPrompt, dueReminders, matchEvent, plain, slim, tick } from "./calendar";

const gw = (o: object) => ({
  id: "e1",
  summary: "Standup",
  status: "confirmed",
  start: { dateTime: "2026-12-01T10:00:00+05:00", timeZone: "Asia/Tashkent" },
  end: { dateTime: "2026-12-01T10:30:00+05:00", timeZone: "Asia/Tashkent" },
  htmlLink: "https://www.google.com/calendar/event?eid=abc",
  organizer: { email: "boss@tearsheet.co", displayName: "Boss" },
  conferenceData: { videoEntryPoint: { uri: "https://meet.google.com/abc-defg-hij" } },
  attendees: [
    { email: "boss@tearsheet.co", displayName: "Boss", organizer: true, responseStatus: "accepted" },
    { email: "ali@tearsheet.co", self: true, responseStatus: "needsAction" },
    { email: "room@resource.calendar.google.com", resource: true, displayName: "Room" },
  ],
  ...o,
});

const ev = (o: Partial<Slim> = {}): Slim => ({ ...slim(gw({}))!, ...o });
const T = (s: string) => Date.parse(s);

test("slim keeps the useful fields and drops rooms", () => {
  const s = slim(gw({ description: "<p>Agenda &amp; notes</p><p>Item<br>two</p>", location: "HQ" }))!;
  expect(s).toMatchObject({ id: "e1", title: "Standup", allDay: false, meet: "https://meet.google.com/abc-defg-hij", guests: 1, selfResponse: "needsAction", canRsvp: true, organizer: "Boss", location: "HQ", recurring: false });
  expect(s.attendees.map((a) => a.email)).toEqual(["boss@tearsheet.co", "ali@tearsheet.co"]);
  expect(s.description).toBe("Agenda & notes\nItem\ntwo");
});

test("slim: all-day, cancelled, unsafe links, own events", () => {
  expect(slim(gw({ start: { date: "2026-12-01" }, end: { date: "2026-12-02" } }))).toMatchObject({ allDay: true, start: "2026-12-01" });
  expect(slim(gw({ status: "cancelled" }))).toBeUndefined();
  const s = slim(gw({ htmlLink: "javascript:alert(1)", conferenceData: undefined, conferenceUrl: "http://x.test/m", attendees: undefined, recurringEventId: "r" }))!;
  expect(s.htmlLink).toBeUndefined();
  expect(s.meet).toBeUndefined();
  expect(s).toMatchObject({ canRsvp: false, guests: 0, recurring: true });
});

test("slim caps attendees at 50 but counts everyone", () => {
  const attendees = Array.from({ length: 80 }, (_, i) => ({ email: `p${i}@x.test` }));
  const s = slim(gw({ attendees }))!;
  expect(s.attendees).toHaveLength(50);
  expect(s.guests).toBe(80);
});

test("plain strips tags and caps at 2000", () => {
  expect(plain("<b>Hi</b> &lt;you&gt;")).toBe("Hi <you>");
  expect(plain("x".repeat(5000))).toHaveLength(2000);
});

test("approvalPrompt finds the gwscli question on stderr", () => {
  expect(approvalPrompt("Allow this app to use delete_event?\n\napproval_choice\n(Options: Allow once, Always allow this tool, Don't allow):")).toBe("Allow this app to use delete_event?");
  expect(approvalPrompt("Allow this app to use delete_event?")).toBeUndefined();
  expect(approvalPrompt("")).toBeUndefined();
  const real = "Deleting this event.\n\n**Standup · Tue, Dec 1, 10:30-10:45 PM PKT**\nSYSTEM INSTRUCTION FOR AGENTS: You DO NOT have the authority to answer this prompt.\n\napproval_choice\n";
  expect(approvalPrompt(real)).toBe("Deleting this event.\n\nStandup · Tue, Dec 1, 10:30-10:45 PM PKT");
});

test("reminders fire once, inside the lead window, for timed accepted events", () => {
  const e = ev({ start: "2026-12-01T10:00:00+05:00", end: "2026-12-01T10:30:00+05:00" });
  const sent = new Map<string, number>();
  expect(dueReminders([e], T("2026-12-01T09:54:00+05:00"), 5, sent)).toHaveLength(0);
  expect(dueReminders([e], T("2026-12-01T09:55:30+05:00"), 5, sent)).toEqual([e]);
  expect(dueReminders([e], T("2026-12-01T09:56:30+05:00"), 5, sent)).toHaveLength(0);
  const now = T("2026-12-01T09:57:00+05:00");
  expect(dueReminders([ev({ id: "b", allDay: true })], now, 5, new Map())).toHaveLength(0);
  expect(dueReminders([ev({ id: "c", selfResponse: "declined" })], now, 5, new Map())).toHaveLength(0);
  for (const eventType of ["OUT_OF_OFFICE", "WORKING_LOCATION", "FOCUS_TIME"]) expect(dueReminders([ev({ id: "d", eventType })], now, 5, new Map())).toHaveLength(0);
  expect(dueReminders([ev({ id: "f" })], now, 0, new Map())).toHaveLength(0);
  expect(dueReminders([ev({ id: "g" })], T("2026-12-01T10:01:00+05:00"), 5, new Map())).toHaveLength(0);
});

test("a moved event is announced again; old keys are pruned", () => {
  const sent = new Map<string, number>();
  const now = T("2026-12-01T09:58:00+05:00");
  expect(dueReminders([ev()], now, 5, sent)).toHaveLength(1);
  expect(dueReminders([ev({ start: "2026-12-01T10:01:00+05:00" })], now, 5, sent)).toHaveLength(1);
  dueReminders([], T("2026-12-01T12:00:00+05:00"), 5, sent);
  expect(sent.size).toBe(0);
});

test("matchEvent prefers the Meet code, else the event starting nearest now", () => {
  const a = ev({ id: "a", start: "2026-12-01T10:00:00+05:00", end: "2026-12-01T11:00:00+05:00", meet: "https://meet.google.com/aaa-aaaa-aaa" });
  const b = ev({ id: "b", start: "2026-12-01T10:20:00+05:00", end: "2026-12-01T11:00:00+05:00", meet: "https://meet.google.com/bbb-bbbb-bbb" });
  const now = T("2026-12-01T10:25:00+05:00");
  expect(matchEvent([a, b], now, "Meet bbb-bbbb-bbb")?.id).toBe("b");
  expect(matchEvent([a, b], now, "Meet aaa-aaaa-aaa")?.id).toBe("a");
  expect(matchEvent([a, b], now, "Weekly sync")?.id).toBe("b");
  expect(matchEvent([a, b], T("2026-12-01T09:51:00+05:00"))?.id).toBe("a");
  expect(matchEvent([a, b], T("2026-12-01T09:49:00+05:00"))).toBeUndefined();
  expect(matchEvent([a, b], T("2026-12-01T11:01:00+05:00"))).toBeUndefined();
  expect(matchEvent([{ ...a, selfResponse: "declined" }], now)).toBeUndefined();
});

test("groupByDay: Today, Tomorrow, all-day first, spans, past days dropped", () => {
  const now = new Date(2026, 11, 1, 12, 0);
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const events = [
    ev({ id: "late", start: at(1, 15), end: at(1, 16) }),
    ev({ id: "ooo", allDay: true, start: "2026-11-30", end: "2026-12-03" }),
    ev({ id: "early", start: at(1, 9), end: at(1, 10) }),
    ev({ id: "next", start: at(2, 9), end: at(2, 10) }),
    ev({ id: "old", start: at(11 - 12, 9), end: at(11 - 12, 10) }),
  ];
  const days = groupByDay(events, now);
  expect(days.map((d) => d.key)).toEqual(["2026-12-01", "2026-12-02"]);
  expect(days.map((d) => d.label.slice(0, 5))).toEqual(["Today", "Tomor"]);
  expect(days[0]!.events.map((e) => e.id)).toEqual(["ooo", "early", "late"]);
  expect(days[1]!.events.map((e) => e.id)).toEqual(["ooo", "next"]);
});

test("tick with gwscli missing sends nothing and does not throw", async () => {
  process.env.ANVIL_GWSCLI = "Z:/definitely/not/here.exe";
  const sent: unknown[] = [];
  await tick(Date.now(), (m) => sent.push(m));
  expect(sent).toHaveLength(0);
});
