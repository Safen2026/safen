import { matchShareContact } from '../../src/utils/contactMatch';
import type { Contact } from '../../src/components/ContactDetailsModal';

const make = (over: Partial<Contact>): Contact => ({
  id: 'c1', name: 'Ada Obi', phone: '08012345678', relationship: 'Friend',
  is_on_app: true, contact_user_id: 'u1', status: 'accepted', ...over,
});

describe('matchShareContact', () => {
  it('matches the one accepted on-app contact whose name contains the text', () => {
    const ada = make({});
    expect(matchShareContact([ada, make({ id: 'c2', name: 'Bola', contact_user_id: 'u2' })], 'ada')).toBe(ada);
  });

  it('ignores case and surrounding spaces', () => {
    const ada = make({});
    expect(matchShareContact([ada], '  ADA  ')).toBe(ada);
  });

  it('does not use the relationship', () => {
    expect(matchShareContact([make({ name: 'Tolu', relationship: 'Sibling' })], 'sister')).toBeNull();
    expect(matchShareContact([make({ name: 'Tolu', relationship: 'Sibling' })], 'sibling')).toBeNull();
  });

  it('returns null when two people match', () => {
    expect(matchShareContact([make({}), make({ id: 'c2', name: 'Ada Bello', contact_user_id: 'u2' })], 'ada')).toBeNull();
  });

  it('ignores pending and declined contacts', () => {
    expect(matchShareContact([make({ status: 'pending' })], 'ada')).toBeNull();
    expect(matchShareContact([make({ status: 'declined' })], 'ada')).toBeNull();
    expect(matchShareContact([make({ status: undefined })], 'ada')).toBeNull();
  });

  it('ignores a pending namesake, so the accepted one still matches', () => {
    const ada = make({});
    expect(matchShareContact([ada, make({ id: 'c2', name: 'Ada Bello', status: 'pending' })], 'ada')).toBe(ada);
  });

  it('ignores contacts who are not on the app or have no user id', () => {
    expect(matchShareContact([make({ is_on_app: false })], 'ada')).toBeNull();
    expect(matchShareContact([make({ contact_user_id: null })], 'ada')).toBeNull();
  });

  it('returns null for no name, an empty name, or no contacts', () => {
    expect(matchShareContact([make({})], null)).toBeNull();
    expect(matchShareContact([make({})], '')).toBeNull();
    expect(matchShareContact([make({})], '   ')).toBeNull();
    expect(matchShareContact([], 'ada')).toBeNull();
  });

  it('treats the name as plain text, not a pattern', () => {
    expect(matchShareContact([make({})], '.*')).toBeNull();
  });
});
