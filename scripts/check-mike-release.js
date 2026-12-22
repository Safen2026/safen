#!/usr/bin/env node
// Release gate for Mike: `npm run check:mike-release`. Exits 1 unless every emergency card
// in src/data/emergencyGuidance.ts is approved with a reviewer and a review date, and the
// app version in app.json is not 1.0.0 (Mike's native modules need a new build, 1.1.0).
// It fails closed: a card it cannot read counts as not approved.
// It is only one item of docs/superpowers/mike-release-checklist.md, not the whole checklist.

const fs = require('fs');
const path = require('path');

const TOPICS = ['kidnap_threat', 'robbery', 'accident', 'fire'];

const quoted = (value) => {
  const m = /^(?:'([^']*)'|"([^"]*)")$/.exec(value);
  return m ? (m[1] ?? m[2]) : null;
};

/** The cards' topic, status, reviewer and review date, read from the TypeScript source as text. */
function readCards(source) {
  const start = source.indexOf('EMERGENCY_GUIDANCE');
  if (start < 0) return [];
  const body = source.slice(start);
  const starts = [...body.matchAll(/\btopic:\s*'([a-z_]+)'/g)];
  return starts.map((m, i) => {
    const block = body.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : undefined);
    const field = (name) => {
      const f = new RegExp(`\\b${name}:\\s*(null|'[^']*'|"[^"]*")`).exec(block);
      return f ? quoted(f[1]) : null;
    };
    return { topic: m[1], status: field('status'), reviewer: field('reviewer'), reviewedOn: field('reviewedOn') };
  });
}

function checkRelease({ guidanceSource, appJson }) {
  const problems = [];
  const cards = readCards(guidanceSource);
  for (const topic of TOPICS) {
    const card = cards.find((c) => c.topic === topic);
    if (!card) {
      problems.push(`No ${topic} card was found.`);
    } else if (card.status !== 'approved' || !card.reviewer?.trim() || !card.reviewedOn?.trim()) {
      problems.push(`The ${topic} card is not approved with a named reviewer and a review date (status: ${card.status ?? 'unknown'}).`);
    }
  }

  let version = null;
  try {
    version = JSON.parse(appJson)?.expo?.version ?? null;
  } catch {
    version = null;
  }
  if (typeof version !== 'string' || version.trim() === '') {
    problems.push('app.json has no expo.version.');
  } else if (version === '1.0.0') {
    problems.push('The app version is still 1.0.0. Mike needs 1.1.0 and a new build, never an update to 1.0.0.');
  }
  return { ok: problems.length === 0, problems };
}

module.exports = { checkRelease, readCards };

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const result = checkRelease({
    guidanceSource: fs.readFileSync(path.join(root, 'src/data/emergencyGuidance.ts'), 'utf8'),
    appJson: fs.readFileSync(path.join(root, 'app.json'), 'utf8'),
  });
  if (result.ok) {
    console.log('Mike release check passed: every card is approved and the version is not 1.0.0.');
    console.log('This is one item only. Work through docs/superpowers/mike-release-checklist.md.');
  } else {
    console.error('Mike release check FAILED:');
    for (const p of result.problems) console.error(`- ${p}`);
    process.exitCode = 1;
  }
}
