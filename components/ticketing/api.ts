export type Attendee = {
  id: number;
  token: string;
  name: string;
  studentId: string | null;
  email: string | null;
  phone: string | null;
  team: string | null;
  source: string;
  createdAt: number;
  checkedInAt: number | null;
  checkedInBy: string | null;
  mailStatus?: 'pending' | 'sending' | 'sent' | 'failed' | null;
  mailSentAt?: number | null;
  ticketReady?: boolean;
};

export type EventInfo = {
  id: number;
  name: string;
  updatedAt: number;
  eventDate: string;
  eventTime: string;
  venue: string;
  emailSubject: string | null;
  emailBody: string | null;
  hasTemplate: boolean;
};

export type EventSummary = EventInfo & { total: number; present: number };

// The event this desk is working on. Every request carries it, so a phone can
// switch events without a separate login. Event 1 is the original Orientation.
const EVENT_KEY = 'mibc-tm-event';
let activeEvent = 1;
try { activeEvent = Number(localStorage.getItem(EVENT_KEY)) || 1; } catch { /* storage is optional */ }

export function getActiveEvent() { return activeEvent; }

export function setActiveEvent(id: number) {
  activeEvent = id;
  try { localStorage.setItem(EVENT_KEY, String(id)); } catch { /* storage is optional */ }
}

export function eventHeaders(): Record<string, string> {
  return { 'x-event-id': String(activeEvent) };
}

export type SupportSummary = { waiting: number; unread: number };

export type Bootstrap = { username: string; event: EventInfo; attendees: Attendee[]; support?: SupportSummary; serverTime: number };

export type CheckInResult = { result: 'checked_in' | 'already' | 'not_found'; attendee: Attendee | null; otherEvent?: { id: number; name: string } | null };

export type RowFields = { name: string; studentId: string; email: string; phone: string; team: string };

export type ImportPreview = {
  total: number;
  ready: number;
  noEmail: number;
  columns: { name: boolean; email: boolean; phone: boolean; team: boolean; studentId: boolean };
  skipped: { line: number | null; name: string; reason: string; row: RowFields }[];
  skippedCount: number;
  invalid: { line: number; reason: string; row: RowFields }[];
  invalidCount: number;
  sample: { name: string; email: string | null; phone: string | null; team: string | null }[];
};

export type ImportResult = { added: Attendee[]; duplicates: number; invalid: { line: number; reason: string }[] };

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export const TOKEN_PATTERN = /^[2-9A-HJ-NP-Z]{12}$/;

export function normalizeToken(text: string) {
  const token = text.trim().toUpperCase();
  return TOKEN_PATTERN.test(token) ? token : null;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/tm/${path}`, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: init.body === undefined ? eventHeaders() : { ...eventHeaders(), 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError('No connection. Check the internet and try again.', 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data.error || `Request failed (${response.status})`, response.status);
  return data as T;
}

export function formatTime(value: number | null) {
  if (!value) return '';
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatDateTime(value: number | null) {
  if (!value) return '';
  return new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// The help desk screens run in the ticket desk (/api/tm) and in /admin
// (/api/campaigns/support), so they take the request function to use.
export type Requester = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
