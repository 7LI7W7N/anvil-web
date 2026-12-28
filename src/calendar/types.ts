// Shared by server/calendar.ts and src/calendar/*. Events live in server memory only; nothing here is persisted.

export type Rsvp = "accepted" | "tentative" | "declined" | "needsAction";

export type Attendee = { name: string; email: string; response: Rsvp; self: boolean; organizer: boolean };

export type Slim = {
  id: string;
  title: string;
  /** ISO with offset, or YYYY-MM-DD when allDay. */
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  /** Google Meet URL (https only). */
  meet?: string;
  htmlLink?: string;
  /** First 50, resource rooms excluded. */
  attendees: Attendee[];
  /** Everyone but you and rooms; the attendees list may be shorter. */
  guests: number;
  selfResponse?: Rsvp;
  /** You are an invitee and not the organizer: Accept / Maybe / Decline apply. */
  canRsvp: boolean;
  organizer?: string;
  eventType: string;
  /** Plain text, 2000 chars max. */
  description?: string;
  recurring: boolean;
};

export type CalState = "ok" | "signed-out" | "missing" | "error";

export type CalList = { state: CalState; message?: string; events: Slim[]; fetchedAt: number; lead: number };

export type Pending = { id: string; prompt: string };

export type WriteResult = { ok: true; event?: Slim } | { pending: Pending };

export const LEADS = [0, 1, 5, 10, 15] as const;
