// Deterministic keyword classifier for news stories. No model calls.
// Returns null when the story is not a safety story (dropped from the feed).
// Severity is never "critical": that is reserved for user-raised SOS alerts.

export type Category =
  | "terrorism"
  | "kidnapping"
  | "banditry"
  | "herder_farmer"
  | "cult_clash"
  | "armed_robbery"
  | "fire"
  | "flood"
  | "road_incident"
  | "unrest_protest"
  | "fraud_scam"
  | "police_activity"
  | "other"; // never returned: no match means null

export type Severity = "info" | "caution" | "warning";

const word = (alternatives: string) => new RegExp(`\\b(?:${alternatives})\\b`, "i");

const EXCLUSIONS = word(
  "super eagles|falcons|afcon|premier league|npfl|nollywood|bbnaija|big brother|striker|goalkeeper|fixture|box office|album",
);

// police_activity fires on an incident word; appointments, policy talk and
// statements carry none, so they are not safety stories. The agency word is
// optional ("Three arrested with fake naira in Lagos" names no agency).
/** Agencies whose incidents land in police_activity. Documentation only: not required to match. */
export const SECURITY_AGENCY = word("police|dss|nscdc|ndlea|army|troops|soldiers|navy|amotekun|operatives");
const POLICE_INCIDENT = word(
  "arrest\\w*|raid\\w*|rescu\\w*|bust\\w*|nab\\w*|seiz\\w*|recover\\w*|manhunt|shoot\\w*|shot|kill\\w*|clash\\w*|intercept\\w*|parade\\w*|dislodg\\w*|neutrali[sz]\\w*|repel\\w*|foil\\w*",
);

// Order matters: first match wins.
const RULES: Array<{ category: Category; pattern: RegExp }> = [
  { category: "terrorism", pattern: word("boko haram|iswap|insurgents?|terroris\\w*|bomb(?:s|ed|ing|ings|er|ers)?|jihadist\\w*|ied") },
  { category: "kidnapping", pattern: word("kidnap\\w*|abduct\\w*|ransom") },
  { category: "banditry", pattern: word("bandit\\w*") },
  { category: "herder_farmer", pattern: word("herders?|herdsmen|fulani|farmers?-herders?") },
  { category: "cult_clash", pattern: word("cult(?:s|ist|ists|ism)?") },
  { category: "armed_robbery", pattern: word("robber\\w*|robbed|armed robbery|gunmen") },
  { category: "unrest_protest", pattern: word("protest\\w*|riot\\w*|demonstration|unrest|curfew") },
  {
    category: "fire",
    pattern: word(
      "fire outbreak|fire|inferno|raz(?:e|es|ed|ing)|gut(?:s|ted)|fire service|tanker explosion|explosion",
    ),
  },
  { category: "flood", pattern: word("flood\\w*|submerged|submerges") },
  { category: "road_incident", pattern: word("accident\\w*|crash\\w*|collision\\w*|collid\\w*|road closure|gridlock|frsc") },
  { category: "fraud_scam", pattern: word("fraud\\w*|scam\\w*|yahoo boys|efcc") },
  { category: "police_activity", pattern: POLICE_INCIDENT },
];

const INFO = word("arrest\\w*|paraded|arraign\\w*|court|sentenced|remanded|convicted|rescued");
const WARNING = word(
  "killed|kill\\w*|dead|death|shot|abduct\\w*|kidnapped|attack\\w*|raz(?:e|es|ed|ing)|explosion|injured|missing",
);

export function classifyByKeywords(
  text: string,
): { category: Category; severity: Severity } | null {
  if (EXCLUSIONS.test(text)) return null;
  const rule = RULES.find((r) => r.pattern.test(text));
  if (!rule) return null;
  const severity: Severity = WARNING.test(text) ? "warning" : INFO.test(text) ? "info" : "caution";
  return { category: rule.category, severity };
}
