import fs from 'fs';
import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkRelease, readCards } = require('../../scripts/check-mike-release');

const card = (topic: string, status: string, reviewer: string, reviewedOn: string) => `
  {
    topic: '${topic}',
    title: 'x',
    steps: ['Call 112.'],
    avoid: [],
    sources: [],
    status: '${status}',
    reviewer: ${reviewer},
    reviewedOn: ${reviewedOn},
  },`;
const source = (...cards: string[]) =>
  `export const EMERGENCY_GUIDANCE: readonly GuidanceCardData[] = [${cards.join('')}\n];\n`;
const approvedAll = source(
  card('kidnap_threat', 'approved', "'Dr A. Reviewer'", "'2027-01-05'"),
  card('robbery', 'approved', "'Dr A. Reviewer'", "'2027-01-05'"),
  card('accident', 'approved', "'Dr A. Reviewer'", "'2027-01-05'"),
  card('fire', 'approved', "'Dr A. Reviewer'", "'2027-01-05'"),
);
const app = (version: string) => JSON.stringify({ expo: { version } });

describe('check-mike-release', () => {
  it('passes when every card is approved with a reviewer and the version is not 1.0.0', () => {
    expect(checkRelease({ guidanceSource: approvedAll, appJson: app('1.1.0') })).toEqual({ ok: true, problems: [] });
  });

  it('fails on a draft card', () => {
    const src = approvedAll.replace("status: 'approved'", "status: 'draft'");
    const r = checkRelease({ guidanceSource: src, appJson: app('1.1.0') });
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toMatch(/kidnap_threat/);
  });

  it('fails on an approved card with no reviewer or no review date', () => {
    const noReviewer = approvedAll.replace("reviewer: 'Dr A. Reviewer'", 'reviewer: null');
    expect(checkRelease({ guidanceSource: noReviewer, appJson: app('1.1.0') }).ok).toBe(false);
    const blank = approvedAll.replace("reviewer: 'Dr A. Reviewer'", "reviewer: ''");
    expect(checkRelease({ guidanceSource: blank, appJson: app('1.1.0') }).ok).toBe(false);
    const noDate = approvedAll.replace("reviewedOn: '2027-01-05'", 'reviewedOn: null');
    expect(checkRelease({ guidanceSource: noDate, appJson: app('1.1.0') }).ok).toBe(false);
  });

  it('fails on version 1.0.0 or no version', () => {
    expect(checkRelease({ guidanceSource: approvedAll, appJson: app('1.0.0') }).problems.join('\n')).toMatch(/1\.0\.0/);
    expect(checkRelease({ guidanceSource: approvedAll, appJson: JSON.stringify({ expo: {} }) }).ok).toBe(false);
  });

  it('fails closed when the cards cannot be read', () => {
    expect(checkRelease({ guidanceSource: 'nothing here', appJson: app('1.1.0') }).ok).toBe(false);
    const three = source(
      card('kidnap_threat', 'approved', "'R'", "'2027-01-05'"),
      card('robbery', 'approved', "'R'", "'2027-01-05'"),
      card('fire', 'approved', "'R'", "'2027-01-05'"),
    );
    expect(checkRelease({ guidanceSource: three, appJson: app('1.1.0') }).problems.join('\n')).toMatch(/accident/);
  });

  it('reads all four cards from the real guidance file', () => {
    const real = fs.readFileSync(path.join(__dirname, '../../src/data/emergencyGuidance.ts'), 'utf8');
    expect(readCards(real).map((c: { topic: string }) => c.topic).sort()).toEqual(
      ['accident', 'fire', 'kidnap_threat', 'robbery'],
    );
  });
});
