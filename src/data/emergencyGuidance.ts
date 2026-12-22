// Fixed emergency cards for Mike. When the server returns a guidance topic, the app
// shows one of these cards and never anything the AI wrote. Cards ship as drafts: only
// the named reviewer may set status to "approved", with reviewer and reviewedOn filled in.
// 112 is the only phone number allowed here (enforced by the tests).

// Same values as GuidanceTopic in supabase/functions/mike-chat/contract.ts (checked by a test).
export type GuidanceTopic = 'kidnap_threat' | 'robbery' | 'accident' | 'fire';

export interface GuidanceCardData {
  topic: GuidanceTopic;
  title: string;
  steps: string[];
  avoid: string[];
  sources: { name: string; url: string }[];
  status: 'draft' | 'approved';
  reviewer: string | null;
  reviewedOn: string | null;
}

const POLICE_COOPERATE = {
  name: 'Nigeria Police advice to cooperate with kidnappers (Tribune)',
  url: 'https://tribuneonlineng.com/cooperate-with-kidnappers-for-your-safety-police-tell-nigerians',
};
const POLICE_KIDNAP_TIPS = {
  name: 'Nigeria Police tips on surviving a kidnapping (Pulse)',
  url: 'https://www.pulse.ng/story/nigeria-police-offer-tips-on-how-to-survive-a-kidnapping-2024081302570031059',
};
const POLICE_ROBBERY = {
  name: 'Nigeria Police on armed criminals (Channels TV)',
  url: 'https://www.channelstv.com/?p=415927',
};
const FRSC_CRASH = {
  name: 'FRSC advice for crash witnesses (Business Post)',
  url: 'https://businesspost.ng/auto/road-accident-scene-witness/',
};
const IFRC_PAPE = {
  name: 'IFRC Public awareness and public education for disaster risk reduction',
  url: 'https://www.ifrc.org/sites/default/files/PAPE-2.0-English.pdf',
};
const FFS_FIRE = {
  name: 'Federal Fire Service advice during a fire (Leadership)',
  url: 'https://leadership.ng/federal-fire-service-urges-households-to-prioritise-safety-at-ramadan',
};

export const EMERGENCY_GUIDANCE: readonly GuidanceCardData[] = [
  {
    topic: 'kidnap_threat',
    title: 'If someone is trying to take you',
    steps: [
      'Stay as calm as you can and do what they tell you.',
      'Do not try a quick escape that you have not planned. It can be too risky.',
      'If police come to rescue you, lie flat on the floor.',
      'When you can do it safely, call 112.',
      'If you can, swipe SOS to alert your contacts.',
    ],
    avoid: [
      'Do not fight or struggle with them.',
      'Do not look them in the eye.',
    ],
    sources: [POLICE_COOPERATE, POLICE_KIDNAP_TIPS],
    status: 'draft',
    reviewer: null,
    reviewedOn: null,
  },
  {
    topic: 'robbery',
    title: 'If you are being robbed',
    steps: [
      'Stay calm. Do what they ask. Your life matters more than your things.',
      'Let the police go after the robbers. They are better able to catch them.',
      'When they have gone and you are safe, call 112.',
      'If you can, swipe SOS to alert your contacts.',
    ],
    avoid: [
      'Do not fight or struggle with them.',
      'Do not chase them.',
    ],
    sources: [POLICE_ROBBERY],
    status: 'draft',
    reviewer: null,
    reviewedOn: null,
  },
  {
    topic: 'accident',
    title: 'If you see a road crash',
    steps: [
      'Stay calm. A crash can be a shock.',
      'Stop in a safe place. Switch off your engine and turn on your hazard lights.',
      'If you have a warning triangle, put it behind the crash.',
      'Call 112. Say where you are, using road landmarks or your phone map.',
      'Keep the hurt person still. Talk to them softly.',
      'Let trained helpers treat the injuries. Do what the 112 operator tells you.',
    ],
    avoid: [
      'Do not let anyone smoke near the crash. Fuel may be leaking.',
      'Do not move a hurt person if you can avoid it.',
    ],
    sources: [FRSC_CRASH],
    status: 'draft',
    reviewer: null,
    reviewedOn: null,
  },
  {
    topic: 'fire',
    title: 'If there is a fire',
    steps: [
      'Shout to warn people. Use the fire alarm if there is one. Get out fast.',
      'Smoke in the room? Get down low and go. Cover your nose and mouth with a damp cloth.',
      'Touch a closed door with the back of your hand. If it is hot, do not open it.',
      'Close doors and windows behind you as you leave.',
      'Cannot get out? Close the door, stay low, open a window a little and signal for help.',
      'If your clothes catch fire: stop, drop to the ground and roll.',
      'When you are out and safe, call 112.',
    ],
    avoid: [
      'Do not open a hot door.',
      'Do not try to put out a large fire.',
      'Do not use water on an oil or electrical fire.',
    ],
    sources: [IFRC_PAPE, FFS_FIRE],
    status: 'draft',
    reviewer: null,
    reviewedOn: null,
  },
];

export function getGuidance(
  topic: GuidanceTopic,
  allowDrafts: boolean = __DEV__,
): GuidanceCardData | null {
  const card = EMERGENCY_GUIDANCE.find((c) => c.topic === topic);
  if (!card) return null;
  if (card.status === 'approved') return card;
  return allowDrafts ? card : null;
}
