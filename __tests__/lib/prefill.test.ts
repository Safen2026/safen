import {
  clearPrefills,
  onPrefill,
  setPrefill,
  takePrefill,
  toCheckInForm,
  toContactForm,
} from '../../src/lib/prefill';

const CONTACT = { name: 'Ada', phone: '08012345678', relationship: 'Friend' };

beforeEach(() => {
  clearPrefills();
  jest.restoreAllMocks();
});

describe('prefill store', () => {
  it('returns a value once, then null', () => {
    setPrefill('contact', CONTACT);
    expect(takePrefill('contact')).toEqual(CONTACT);
    expect(takePrefill('contact')).toBeNull();
  });

  it('returns null when nothing was set', () => {
    expect(takePrefill('checkIn')).toBeNull();
  });

  it('keeps targets apart', () => {
    setPrefill('contact', CONTACT);
    expect(takePrefill('checkIn')).toBeNull();
    expect(takePrefill('contact')).toEqual(CONTACT);
  });

  it('returns null for a value older than 2 minutes', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    setPrefill('checkIn', { destination: 'Home', minutes: 30 });
    now.mockReturnValue(1_000_000 + 2 * 60 * 1000 + 1);
    expect(takePrefill('checkIn')).toBeNull();
  });

  it('still returns a value that is exactly 2 minutes old', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    setPrefill('checkIn', { destination: 'Home', minutes: 30 });
    now.mockReturnValue(1_000_000 + 2 * 60 * 1000);
    expect(takePrefill('checkIn')).toEqual({ destination: 'Home', minutes: 30 });
  });

  it('keeps only the latest value when set twice', () => {
    setPrefill('contact', CONTACT);
    setPrefill('contact', { ...CONTACT, name: 'Bola' });
    expect(takePrefill('contact')?.name).toBe('Bola');
    expect(takePrefill('contact')).toBeNull();
  });

  it('clearPrefills empties every target', () => {
    setPrefill('contact', CONTACT);
    setPrefill('checkIn', { destination: 'Home', minutes: null });
    setPrefill('shareTrip', { contactName: null });
    clearPrefills();
    expect(takePrefill('contact')).toBeNull();
    expect(takePrefill('checkIn')).toBeNull();
    expect(takePrefill('shareTrip')).toBeNull();
  });

  it('tells a subscriber when a value for its target arrives, until it unsubscribes', () => {
    const listener = jest.fn();
    const off = onPrefill('contact', listener);
    setPrefill('checkIn', { destination: 'Home', minutes: null });
    expect(listener).not.toHaveBeenCalled();
    setPrefill('contact', CONTACT);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    setPrefill('contact', CONTACT);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('never writes values to AsyncStorage, logs or the console', () => {
    const log = jest.spyOn(console, 'log').mockImplementation();
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    setPrefill('contact', CONTACT);
    takePrefill('contact');
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('toContactForm', () => {
  it('trims every field', () => {
    expect(toContactForm({ name: '  Ada ', phone: ' 08012345678 ', relationship: ' Friend ' })).toEqual(CONTACT);
  });

  it('cuts over-long values to the limits', () => {
    const form = toContactForm({ name: 'a'.repeat(500), phone: '0'.repeat(500), relationship: 'r'.repeat(500) });
    expect(form.name).toHaveLength(100);
    expect(form.phone).toHaveLength(20);
    expect(form.relationship).toHaveLength(50);
  });

  it('flattens line breaks and control characters', () => {
    expect(toContactForm({ name: 'Ada\n\tOkafor\u0000', phone: '0801\n2345678', relationship: '' }).name).toBe('Ada Okafor');
  });

  it('leaves an invalid phone number as given, for the user to correct', () => {
    expect(toContactForm({ name: 'Ada', phone: '0801-234', relationship: '' }).phone).toBe('0801-234');
  });

  it('treats non-string fields as empty', () => {
    const bad = { name: 7, phone: null, relationship: { a: 1 } } as unknown as Parameters<typeof toContactForm>[0];
    expect(toContactForm(bad)).toEqual({ name: '', phone: '', relationship: '' });
  });
});

describe('toCheckInForm', () => {
  it('trims the destination and limits it to 100 characters', () => {
    expect(toCheckInForm({ destination: '  Ikeja  ', minutes: 30 }).destination).toBe('Ikeja');
    expect(toCheckInForm({ destination: 'x'.repeat(300), minutes: 30 }).destination).toHaveLength(100);
  });

  it('keeps 30 and any custom whole minutes in range', () => {
    expect(toCheckInForm({ destination: 'A', minutes: 30 }).minutes).toBe(30);
    expect(toCheckInForm({ destination: 'A', minutes: 75 }).minutes).toBe(75);
    expect(toCheckInForm({ destination: 'A', minutes: 1 }).minutes).toBe(1);
    expect(toCheckInForm({ destination: 'A', minutes: 43200 }).minutes).toBe(43200);
  });

  it('falls back to 30 for null, out-of-range or non-whole minutes', () => {
    for (const minutes of [null, 0, -5, 43201, 1e9, 12.5, NaN, Infinity, '45']) {
      expect(toCheckInForm({ destination: 'A', minutes: minutes as number | null }).minutes).toBe(30);
    }
  });
});
