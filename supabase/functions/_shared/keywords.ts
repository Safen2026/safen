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
  { category: "police_activity", pattern: word("police|arrest\\w*|raid\\w*|dss|nscdc|army|troops") },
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
