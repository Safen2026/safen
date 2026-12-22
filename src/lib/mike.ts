/**
 * Client for the `mike-chat` edge function.
 *
 * The types mirror supabase/functions/mike-chat (contract.ts and index.ts); the app
 * cannot import Deno files, as reportQuality.ts does for its function. The server is
 * trusted but verified: anything malformed becomes `unavailable`, unknown actions and
 * actions with bad fields are dropped, and sendToMike never throws.
 *
 * Message text is never logged or stored here.
 */
import { supabase } from './supabase';
import type { GuidanceTopic } from '../data/emergencyGuidance';
import { POLICE_PRO_NUMBERS } from '../data/policeNumbers';
import { CONTACT_RELATIONSHIPS } from '../utils/contactUtils';
import { MAX_ACTIONS, MIKE_ERROR_TEXT, MIKE_TIMEOUT_MS } from '../constants/mike';

export type { GuidanceTopic };

export type ScreenName =
  | 'contacts' | 'report' | 'helplines' | 'updates'
  | 'medical_profile' | 'permissions' | 'safety_guidelines';
export type Relationship = 'Parent' | 'Sibling' | 'Spouse' | 'Friend' | 'Colleague' | 'Other';
export type ReportCategory = 'medical' | 'fire' | 'security' | 'missing_person';

export type MikeAction =
  | { type: 'add_contact'; name: string; relationship: Relationship | null; phone: string | null }
  | { type: 'start_check_in'; destination: string; minutes: number | null }
  | { type: 'share_trip'; contact_name: string | null }
  | {
      type: 'draft_report'; category: ReportCategory; details: string;
      last_seen_at: string | null; police_reference: string | null;
    }
  | { type: 'show_helpline'; state_code: string | null } // null means 112
  | { type: 'open_screen'; screen: ScreenName }
  | { type: 'show_sos' };

export interface ChatMessage { role: 'user' | 'assistant'; text: string }

export interface UpdateItem {
  id: string;
  kind: 'news' | 'community';
  headline: string;
  summary: string;
  category: string;
  severity: string;
  occurred_at: string;
  source_label: string;
  source_url: string | null;
  scope: 'lga' | 'state' | 'nearby' | 'national';
}

export interface UpdatesResult {
  local: UpdateItem[];
  national: UpdateItem[];
  areaKnown: boolean;
  nearbySearched: boolean;
  newsAreaUpdatedAt: string | null;
  positionUpdatedAt: string | null;
}

/**
 * The server's ChatResponse, plus `offline`, which only the app can tell
 * (the request never reached the server).
 */
export interface ChatResponse {
  status: 'ok' | 'limited' | 'unavailable' | 'disabled' | 'offline';
  text: string;
  immediate_danger: boolean;
  guidance_topic: GuidanceTopic | null;
  actions: MikeAction[];
  updates: UpdatesResult | null;
  remaining: number | null;
}

const STATUSES = ['ok', 'limited', 'unavailable', 'disabled'] as const;
const TOPICS: readonly string[] = ['kidnap_threat', 'robbery', 'accident', 'fire'];
const SCREENS: readonly string[] = [
  'contacts', 'report', 'helplines', 'updates', 'medical_profile', 'permissions', 'safety_guidelines',
];
const CATEGORIES: readonly string[] = ['medical', 'fire', 'security', 'missing_person'];
const SCOPES: readonly string[] = ['lga', 'state', 'nearby', 'national'];
const STATE_CODES: ReadonlySet<string> = new Set(POLICE_PRO_NUMBERS.map((p) => p.stateCode));
const MIN_CHECK_IN_MINUTES = 1;
const MAX_CHECK_IN_MINUTES = 43200;
const MAX_TEXT = 4000;

const sosAnd112 = (): MikeAction[] => [{ type: 'show_helpline', state_code: null }, { type: 'show_sos' }];

/** What the chat gets when the request fails or the answer cannot be trusted. Always points to SOS and 112. */
function failure(status: 'unavailable' | 'offline'): ChatResponse {
  return {
    status,
    text: MIKE_ERROR_TEXT[status],
    immediate_danger: false,
    guidance_topic: null,
    actions: sosAnd112(),
    updates: null,
    remaining: null,
  };
}

// ── validation ───────────────────────────────────────────────────────────────

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const nonBlank = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function parseAction(a: unknown): MikeAction | null {
  if (!isRecord(a)) return null;
  switch (a.type) {
    case 'add_contact': {
      if (!nonBlank(a.name) || !strOrNull(a.phone)) return null;
      const rel = a.relationship;
      if (rel !== null && !(isStr(rel) && CONTACT_RELATIONSHIPS.includes(rel))) return null;
      return { type: 'add_contact', name: a.name, relationship: rel as Relationship | null, phone: a.phone };
    }
    case 'start_check_in': {
      if (!nonBlank(a.destination)) return null;
      const m = a.minutes;
      const minutes = typeof m === 'number' && Number.isInteger(m) &&
        m >= MIN_CHECK_IN_MINUTES && m <= MAX_CHECK_IN_MINUTES ? m : null;
      return { type: 'start_check_in', destination: a.destination, minutes };
    }
    case 'share_trip':
      return strOrNull(a.contact_name) ? { type: 'share_trip', contact_name: a.contact_name } : null;
    case 'draft_report':
      if (!isStr(a.category) || !CATEGORIES.includes(a.category) || !nonBlank(a.details)) return null;
      if (!strOrNull(a.last_seen_at) || !strOrNull(a.police_reference)) return null;
      return {
        type: 'draft_report', category: a.category as ReportCategory, details: a.details,
        last_seen_at: a.last_seen_at, police_reference: a.police_reference,
      };
    case 'show_helpline':
      if (a.state_code === null) return { type: 'show_helpline', state_code: null };
      return isStr(a.state_code) && STATE_CODES.has(a.state_code)
        ? { type: 'show_helpline', state_code: a.state_code }
        : null;
    case 'open_screen':
      return isStr(a.screen) && SCREENS.includes(a.screen)
        ? { type: 'open_screen', screen: a.screen as ScreenName }
        : null;
    case 'show_sos':
      return { type: 'show_sos' };
    default:
      return null;
  }
}

/** At most MAX_ACTIONS, and SOS and the 112 card are never lost to the cap. */
function capActions(actions: MikeAction[]): MikeAction[] {
  const must = (a: MikeAction) => a.type === 'show_sos' || (a.type === 'show_helpline' && a.state_code === null);
  const out = [...actions];
  while (out.length > MAX_ACTIONS) {
    const i = out.findLastIndex((a) => !must(a));
    out.splice(i === -1 ? out.length - 1 : i, 1);
  }
  return out;
}

function parseItem(v: unknown): UpdateItem | null {
  if (!isRecord(v)) return null;
  if (v.kind !== 'news' && v.kind !== 'community') return null;
  if (!isStr(v.scope) || !SCOPES.includes(v.scope)) return null;
  for (const key of ['id', 'headline', 'summary', 'category', 'severity', 'occurred_at', 'source_label']) {
    if (!isStr(v[key])) return null;
  }
  if (!strOrNull(v.source_url)) return null;
  return {
    id: v.id as string, kind: v.kind, headline: v.headline as string, summary: v.summary as string,
    category: v.category as string, severity: v.severity as string, occurred_at: v.occurred_at as string,
    source_label: v.source_label as string, source_url: v.source_url, scope: v.scope as UpdateItem['scope'],
  };
}

function parseUpdates(v: unknown): UpdatesResult | null {
  if (!isRecord(v) || !Array.isArray(v.local) || !Array.isArray(v.national)) return null;
  if (typeof v.areaKnown !== 'boolean' || typeof v.nearbySearched !== 'boolean') return null;
  if (!strOrNull(v.newsAreaUpdatedAt) || !strOrNull(v.positionUpdatedAt)) return null;
  const items = (list: unknown[]) => list.map(parseItem).filter((i): i is UpdateItem => i !== null);
  return {
    local: items(v.local), national: items(v.national), areaKnown: v.areaKnown,
    nearbySearched: v.nearbySearched, newsAreaUpdatedAt: v.newsAreaUpdatedAt,
    positionUpdatedAt: v.positionUpdatedAt,
  };
}

/** A trustworthy ChatResponse, or null when the data is not one. */
function parseResponse(data: unknown): ChatResponse | null {
  if (!isRecord(data)) return null;
  const status = STATUSES.find((s) => s === data.status);
  if (!status) return null;
  if (typeof data.immediate_danger !== 'boolean' || !Array.isArray(data.actions)) return null;
  if (status === 'ok' && !nonBlank(data.text)) return null;
  const actions = capActions(data.actions.map(parseAction).filter((a): a is MikeAction => a !== null));
  return {
    status,
    text: nonBlank(data.text) ? data.text.slice(0, MAX_TEXT) : MIKE_ERROR_TEXT[status === 'ok' ? 'unavailable' : status],
    immediate_danger: data.immediate_danger,
    guidance_topic: isStr(data.guidance_topic) && TOPICS.includes(data.guidance_topic)
      ? (data.guidance_topic as GuidanceTopic)
      : null,
    actions,
    updates: parseUpdates(data.updates),
    remaining: typeof data.remaining === 'number' && Number.isFinite(data.remaining) ? data.remaining : null,
  };
}

// ── request ──────────────────────────────────────────────────────────────────

/**
 * Sends the recent messages to Mike and returns the validated answer. Never throws.
 * No answer in 25 seconds, any HTTP error and any malformed answer give `unavailable`;
 * a request that never reached the server gives `offline`.
 */
export async function sendToMike(messages: ChatMessage[]): Promise<ChatResponse> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), MIKE_TIMEOUT_MS);
    });
    const call = supabase.functions
      .invoke('mike-chat', { body: { messages }, timeout: MIKE_TIMEOUT_MS })
      .then((r) => r as { data: unknown; error: { name?: string } | null });

    const res = await Promise.race([call, timeout]);
    if (!res) {
      call.catch(() => {}); // a late failure must not surface
      return failure('unavailable');
    }
    if (res.error) {
      return failure(res.error.name === 'FunctionsFetchError' ? 'offline' : 'unavailable');
    }
    return parseResponse(res.data) ?? failure('unavailable');
  } catch {
    return failure('unavailable');
  } finally {
    clearTimeout(timer);
  }
}
