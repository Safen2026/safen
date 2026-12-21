/**
 * In-memory hand-off from Mike to a form. Mike suggests, the app opens the
 * existing form already filled in, and only the user's own press on that
 * form's button saves or starts anything.
 *
 * Values come from an AI reply, so they are untrusted. They live in this
 * module's memory only: never in a route parameter, a URL, a log or storage.
 */
import { CONTACT_RELATIONSHIPS } from '../utils/contactUtils';
import type { IncidentType } from '../components/report/IncidentTypeSelection';

export interface PrefillMap {
  contact: { name: string; phone: string; relationship: string };
  checkIn: { destination: string; minutes: number | null };
  report: { category: IncidentType; details: string; lastSeenAt: string | null; policeReference: string | null };
  shareTrip: { contactName: string | null };
}

type Target = keyof PrefillMap;

/** A prefill nobody opened within this time is stale and is dropped. */
const MAX_AGE_MS = 2 * 60 * 1000;

const store = new Map<Target, { value: unknown; at: number }>();
const listeners = new Map<Target, Set<() => void>>();

export function setPrefill<K extends Target>(target: K, value: PrefillMap[K]): void {
  store.set(target, { value, at: Date.now() });
  listeners.get(target)?.forEach((listener) => listener());
}

/** Returns the value once, then null. Values older than 2 minutes are dropped. */
export function takePrefill<K extends Target>(target: K): PrefillMap[K] | null {
  const entry = store.get(target);
  store.delete(target);
  if (!entry) return null;
  const age = Date.now() - entry.at;
  // A negative age means the clock moved back; that cannot be trusted either.
  if (age < 0 || age > MAX_AGE_MS) return null;
  return entry.value as PrefillMap[K];
}

export function clearPrefills(): void {
  store.clear();
}

/** Lets a screen that is already open hear about a prefill that arrives later. */
export function onPrefill(target: Target, listener: () => void): () => void {
  const set = listeners.get(target) ?? new Set<() => void>();
  set.add(listener);
  listeners.set(target, set);
  return () => {
    set.delete(listener);
  };
}

// ── Cleaning values from an AI reply ─────────────────────────────

export const MAX_CONTACT_NAME = 100;
/** A phone number is never cut short (that could make a different valid number); past this it is left empty. */
export const MAX_CONTACT_PHONE = 40;
export const MAX_DESTINATION = 100;
/** What the check-in modal's custom duration allows. */
export const MIN_CHECK_IN_MINUTES = 1;
export const MAX_CHECK_IN_MINUTES = 43200;
export const DEFAULT_CHECK_IN_MINUTES = 30;

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, max).trim();
}

function cleanPhone(value: unknown): string {
  const phone = clean(value, Number.MAX_SAFE_INTEGER);
  return phone.length > MAX_CONTACT_PHONE ? '' : phone;
}

function cleanRelationship(value: unknown): string {
  const wanted = clean(value, 50).toLowerCase();
  return CONTACT_RELATIONSHIPS.find((rel) => rel.toLowerCase() === wanted) ?? '';
}

/**
 * Trimmed and length-limited. A bad phone number stays as given so the user
 * can correct it. A relationship the form does not offer is dropped, so the
 * user picks one instead of saving a value they never saw.
 */
export function toContactForm(value: PrefillMap['contact']) {
  return {
    name: clean(value?.name, MAX_CONTACT_NAME),
    phone: cleanPhone(value?.phone),
    relationship: cleanRelationship(value?.relationship),
  };
}

/** Minutes the modal cannot take fall back to its default of 30. */
export function toCheckInForm(value: PrefillMap['checkIn']) {
  const minutes = value?.minutes;
  const usable =
    typeof minutes === 'number' &&
    Number.isInteger(minutes) &&
    minutes >= MIN_CHECK_IN_MINUTES &&
    minutes <= MAX_CHECK_IN_MINUTES;
  return {
    destination: clean(value?.destination, MAX_DESTINATION),
    minutes: usable ? minutes : DEFAULT_CHECK_IN_MINUTES,
  };
}
