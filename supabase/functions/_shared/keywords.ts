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
  | "police_activity";

export type Severity = "info" | "caution" | "warning";

const word = (alternatives: string) => new RegExp(`\\b(?:${alternatives})\\b`, "i");

const EXCLUSIONS = word(
  "super eagles|falcons|afcon|premier league|npfl|nollywood|bbnaija|big brother|striker|goalkeeper|coach|match|fixture|box office|album",
);

// Order matters: first match wins.
const RULES: Array<{ category: Category; pattern: RegExp }> = [
  { category: "terrorism", pattern: word("boko haram|iswap|insurgents?|suicide bomb\\w*|ied") },
  { category: "kidnapping", pattern: word("kidnap\\w*|abduct\\w*|ransom") },
  { category: "banditry", pattern: word("bandit\\w*") },
  { category: "herder_farmer", pattern: word("herders?|farmers?-herders?") },
  { category: "cult_clash", pattern: word("cult\\w*") },
  { category: "armed_robbery", pattern: word("robber\\w*|robbed|armed robbery|gunmen") },
  {
    category: "fire",
    pattern: word(
      "fire outbreak|fire|inferno|raz(?:e|es|ed|ing)|gut(?:s|ted)|fire service|tanker explosion|explosion",
    ),
  },
  { category: "flood", pattern: word("flood\\w*|submerged|submerges") },
  { category: "road_incident", pattern: word("accident|crash|collision|road closure|gridlock|frsc") },
  { category: "unrest_protest", pattern: word("protest\\w*|riot\\w*|demonstration|unrest|curfew") },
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
  const severity: Severity = INFO.test(text) ? "info" : WARNING.test(text) ? "warning" : "caution";
  return { category: rule.category, severity };
}
