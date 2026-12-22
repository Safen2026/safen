/**
 * What Mike's suggestions say and do. Mike only prepares: runAction is called from an
 * ActionCard press and nowhere else, and it opens a form, the dialer or the SOS sheet.
 * Every form still needs the user's own press on its own button to save or start.
 *
 * Forms on a tab are reached with dismissTo, which goes back to the tabs already open
 * under Mike's screen (a push would mount a second set of tabs). The tab's focus effect
 * then takes the prefill.
 */
import type { Href, Router } from 'expo-router';
import type { MikeAction, ReportCategory, ScreenName } from './mike';
import { setPrefill } from './prefill';
import { POLICE_PRO_NUMBERS } from '../data/policeNumbers';
import { dialEmergencyNumber, findPoliceContactByStateCode, formatDisplayPhone } from '../utils/emergencyDial';

export interface ActionText {
  title: string;
  detail: string;
  button: string;
  /** What the user still has to do themselves, shown under the button. */
  note?: string;
}

export interface ActionHandlers {
  openSos?: () => void;
}

const CATEGORY_LABEL: Record<ReportCategory, string> = {
  medical: 'Medical',
  fire: 'Fire',
  security: 'Security',
  missing_person: 'Missing person',
};

/** Permissions opened from Mike finishes by going back, not by opening a second set of tabs. */
export const PERMISSIONS_FROM_MIKE = '/permissions?from=mike' as const;

const SCREENS: Record<ScreenName, { title: string; href: Href; tab: boolean }> = {
  contacts: { title: 'Emergency contacts', href: '/(tabs)/contacts', tab: true },
  report: { title: 'Report an incident', href: '/(tabs)/report', tab: true },
  helplines: { title: 'Helplines', href: '/(tabs)/helplines', tab: true },
  updates: { title: 'Safety updates', href: '/(tabs)/updates', tab: true },
  medical_profile: { title: 'Medical profile', href: '/medical-profile', tab: false },
  permissions: { title: 'App permissions', href: PERMISSIONS_FROM_MIKE, tab: false },
  safety_guidelines: { title: 'Safety guidelines', href: '/safety-guidelines', tab: false },
};

const DEFAULT_CHECK_IN_MINUTES = 30;

/** The state's police public relations contact, or null for 112. */
export function helplineFor(stateCode: string | null) {
  return findPoliceContactByStateCode(POLICE_PRO_NUMBERS, stateCode);
}

export function describeAction(action: MikeAction): ActionText {
  switch (action.type) {
    case 'add_contact':
      return {
        title: 'Add emergency contact',
        detail: [action.name, action.relationship].filter(Boolean).join(' · '),
        button: 'Open form',
        note: action.phone
          ? 'Check the details, then press Save yourself.'
          : "You'll add the number and press Save yourself.",
      };
    case 'start_check_in':
      return {
        title: 'Start a safe check-in',
        detail: `${action.destination} · ${action.minutes ?? DEFAULT_CHECK_IN_MINUTES} min`,
        button: 'Open form',
        note: 'Nothing starts until you press Start Check-In.',
      };
    case 'share_trip':
      return {
        title: 'Share your trip',
        detail: action.contact_name ?? 'Choose who to share with',
        button: 'Open',
        note: 'Nothing is shared until you press Start Sharing.',
      };
    case 'draft_report':
      return {
        title: 'Draft a report',
        detail: CATEGORY_LABEL[action.category],
        button: 'Open form',
        note: 'Nothing is sent until you submit it yourself.',
      };
    case 'show_helpline': {
      const police = helplineFor(action.state_code);
      if (!police) return { title: 'Emergency services', detail: '112 · Police, fire and medical', button: 'Call 112' };
      return {
        title: 'Police public relations',
        detail: `${police.state} · ${formatDisplayPhone(police.phone)}`,
        button: 'Call',
      };
    }
    case 'open_screen':
      return { title: SCREENS[action.screen].title, detail: 'Opens in Safen', button: 'Open' };
    case 'show_sos':
      return { title: 'Send SOS', detail: 'Opens the SOS swipe. Nothing is sent until you swipe.', button: 'Open SOS' };
  }
}

export async function runAction(action: MikeAction, router: Router, handlers: ActionHandlers = {}): Promise<void> {
  switch (action.type) {
    case 'add_contact':
      setPrefill('contact', { name: action.name, relationship: action.relationship ?? '', phone: action.phone ?? '' });
      router.dismissTo('/(tabs)/contacts');
      return;
    case 'start_check_in':
      setPrefill('checkIn', { destination: action.destination, minutes: action.minutes });
      router.dismissTo('/(tabs)');
      return;
    case 'share_trip':
      setPrefill('shareTrip', { contactName: action.contact_name });
      router.dismissTo('/(tabs)/contacts');
      return;
    case 'draft_report':
      setPrefill('report', {
        category: action.category,
        details: action.details,
        lastSeenAt: action.last_seen_at,
        policeReference: action.police_reference,
      });
      router.dismissTo('/(tabs)/report');
      return;
    case 'show_helpline': {
      const police = helplineFor(action.state_code);
      if (police) await dialEmergencyNumber(police.phone, `${police.state} Police public relations`);
      else await dialEmergencyNumber('112', 'Emergency services');
      return;
    }
    case 'open_screen': {
      const target = SCREENS[action.screen];
      if (target.tab) router.dismissTo(target.href);
      else router.push(target.href);
      return;
    }
    case 'show_sos':
      handlers.openSos?.();
      return;
  }
}
