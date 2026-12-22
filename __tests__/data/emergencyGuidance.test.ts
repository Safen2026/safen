import fs from 'fs';
import path from 'path';
import { EMERGENCY_GUIDANCE, getGuidance, type GuidanceTopic } from '../../src/data/emergencyGuidance';

const TOPICS: GuidanceTopic[] = ['kidnap_threat', 'robbery', 'accident', 'fire'];

function textOf(card: (typeof EMERGENCY_GUIDANCE)[number]): string[] {
  return [card.title, ...card.steps, ...card.avoid];
}

describe('emergency guidance data', () => {
  it('has exactly one card per topic', () => {
    expect(EMERGENCY_GUIDANCE.map((c) => c.topic).sort()).toEqual([...TOPICS].sort());
  });

  it('matches the server GuidanceTopic values', () => {
    const contract = fs.readFileSync(
      path.join(__dirname, '../../supabase/functions/mike-chat/contract.ts'),
      'utf8',
    );
    const line = contract.split('\n').find((l) => l.startsWith('export type GuidanceTopic')) ?? '';
    const server = (line.match(/"([a-z_]+)"/g) ?? []).map((s) => s.replace(/"/g, '')).sort();
    expect(server).toEqual([...TOPICS].sort());
  });

  it.each(TOPICS)('%s has 3 to 7 short steps', (topic) => {
    const card = EMERGENCY_GUIDANCE.find((c) => c.topic === topic)!;
    expect(card.steps.length).toBeGreaterThanOrEqual(3);
    expect(card.steps.length).toBeLessThanOrEqual(7);
    for (const s of card.steps) expect(s.length).toBeLessThanOrEqual(120);
    expect(card.avoid.length).toBeGreaterThan(0);
    for (const s of card.avoid) expect(s.length).toBeLessThanOrEqual(120);
  });

  it.each(TOPICS)('%s lists at least one https source', (topic) => {
    const card = EMERGENCY_GUIDANCE.find((c) => c.topic === topic)!;
    expect(card.sources.some((s) => s.url.startsWith('https://'))).toBe(true);
  });

  it('an approved card has a reviewer and a date', () => {
    for (const c of EMERGENCY_GUIDANCE) {
      if (c.status === 'approved') {
        expect(c.reviewer).toBeTruthy();
        expect(c.reviewedOn).toBeTruthy();
      } else {
        expect(c.reviewer).toBeNull();
        expect(c.reviewedOn).toBeNull();
      }
    }
  });

  it('getGuidance(topic, false) never returns a draft', () => {
    for (const t of TOPICS) {
      const card = getGuidance(t, false);
      expect(card === null || card.status === 'approved').toBe(true);
    }
  });

  it('getGuidance(topic, true) returns the draft card', () => {
    for (const t of TOPICS) expect(getGuidance(t, true)?.topic).toBe(t);
  });

  it('shows no phone number other than 112', () => {
    for (const c of EMERGENCY_GUIDANCE) {
      for (const text of textOf(c)) {
        const runs = text.match(/\+?\d[\d\s\-().]*\d|\d/g) ?? [];
        for (const run of runs) {
          const digits = run.replace(/\D/g, '');
          if (digits.length >= 3) expect(digits).toBe('112');
        }
      }
    }
  });

  it('never tells people to confront, chase or negotiate', () => {
    const banned = /\b(fight back|confront|chase|negotiate|bargain|overpower|go after|run after|pursue|follow them|resist)\b/i;
    for (const c of EMERGENCY_GUIDANCE) {
      for (const s of c.steps) expect(s).not.toMatch(banned);
    }
  });

  it('only offers 112 and SOS to a person being held when no one can see or hear', () => {
    const card = EMERGENCY_GUIDANCE.find((c) => c.topic === 'kidnap_threat')!;
    expect(card.title).toBe('If you are being taken or held');
    expect(card.steps.length).toBeGreaterThanOrEqual(3);
    const call = card.steps.filter((x) => /112/.test(x));
    const sos = card.steps.filter((x) => /SOS/.test(x));
    expect(call.length).toBe(1);
    expect(sos.length).toBe(1);
    expect(call[0]).toMatch(/without being seen or heard/);
    expect(sos[0]).toMatch(/no one can see or hear you/);
    expect(sos[0]).toMatch(/vibrate/);
  });

  it('lists no unidentified or unrelated source', () => {
    for (const c of EMERGENCY_GUIDANCE) {
      for (const s of c.sources) expect(s.url).not.toContain('npf.gov.ng');
    }
  });

  it('keeps park out of the way for someone who stopped to help', () => {
    const crash = EMERGENCY_GUIDANCE.find((c) => c.topic === 'accident')!;
    expect(crash.steps.some((x) => /park out of the way/.test(x))).toBe(true);
  });

  it('lists no source that is known to be dead', () => {
    for (const c of EMERGENCY_GUIDANCE) {
      for (const s of c.sources) expect(s.url).not.toContain('pulse.ng');
    }
  });

  it('has no step that is repeated as a Do not line', () => {
    const fire = EMERGENCY_GUIDANCE.find((c) => c.topic === 'fire')!;
    expect(fire.avoid.some((a) => /hot door/i.test(a))).toBe(false);
    const crash = EMERGENCY_GUIDANCE.find((c) => c.topic === 'accident')!;
    expect(crash.title).toBe('At a road crash');
    expect(crash.avoid.some((a) => /move a hurt/i.test(a))).toBe(false);
  });
});
