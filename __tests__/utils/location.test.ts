import {
  formatAddress,
  formatCoordinateLabel,
  getDistanceMeters,
  resolveAddressFromGeocode,
} from '../../src/utils/location';

type MinimalAddress = {
  city: string | null;
  country: string | null;
  district: string | null;
  formattedAddress?: string | null;
  isoCountryCode: string | null;
  name: string | null;
  postalCode: string | null;
  region: string | null;
  street: string | null;
  streetNumber: string | null;
  subregion: string | null;
  timezone: string | null;
};

function makePlace(overrides: Partial<MinimalAddress> = {}): MinimalAddress {
  return {
    city: null,
    country: null,
    district: null,
    formattedAddress: null,
    isoCountryCode: null,
    name: null,
    postalCode: null,
    region: null,
    street: null,
    streetNumber: null,
    subregion: null,
    timezone: null,
    ...overrides,
  };
}

describe('formatAddress', () => {
  it('formats street + city', () => {
    const result = formatAddress(
      makePlace({ street: 'Broad Street', city: 'Lagos' }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Broad Street, Lagos');
  });

  it('prepends street number when present', () => {
    const result = formatAddress(
      makePlace({
        street: 'Victoria Island',
        streetNumber: '42',
        city: 'Lagos',
      }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('42 Victoria Island, Lagos');
  });

  it('keeps neighborhood district alongside street and city for mapped homes', () => {
    const result = formatAddress(
      makePlace({
        streetNumber: '14',
        street: 'Admiralty Way',
        district: 'Lekki Phase 1',
        city: 'Lekki',
        region: 'Lagos',
      }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('14 Admiralty Way, Lekki Phase 1, Lagos');
  });

  it('includes distinct building/estate name alongside street when useful', () => {
    const result = formatAddress(
      makePlace({
        name: 'Plot 7',
        street: 'Freedom Way',
        district: 'Lekki Phase 1',
        city: 'Lagos',
      }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Plot 7, Freedom Way, Lekki Phase 1, Lagos');
  });

  it('deduplicates place name when it matches the street line', () => {
    const result = formatAddress(
      makePlace({
        streetNumber: '14',
        street: 'Admiralty Way',
        name: '14 Admiralty Way',
        city: 'Lagos',
      }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('14 Admiralty Way, Lagos');
  });

  it('uses subregion as secondary when city is absent', () => {
    const result = formatAddress(
      makePlace({ street: 'Ring Road', subregion: 'Ikeja' }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Ring Road, Ikeja');
  });

  it('uses region as secondary when city and subregion are absent', () => {
    const result = formatAddress(
      makePlace({ street: 'Airport Road', region: 'Lagos State' }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Airport Road, Lagos State');
  });

  it('uses name when street is absent and name has no plus code', () => {
    const result = formatAddress(
      makePlace({ name: 'Ikeja Mall', city: 'Lagos' }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Ikeja Mall, Lagos');
  });

  it('skips plus codes (e.g. "6FR+9G") and falls through to district', () => {
    const result = formatAddress(
      makePlace({
        name: '6FR+9G',
        district: 'Surulere',
        city: 'Lagos',
      }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Surulere, Lagos');
  });

  it('ignores "Unnamed Road" placeholder when landmark or district is available', () => {
    const result = formatAddress(
      makePlace({
        street: 'Unnamed Road',
        name: 'Palm View Estate',
        district: 'Sangotedo',
        city: 'Lekki',
      }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Palm View Estate, Sangotedo, Lekki');
  });

  it('preserves "Unnamed Road" only if nothing else exists and no coordinates are provided', () => {
    const result = formatAddress(
      makePlace({ street: 'Unnamed Road' }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Unnamed Road');
  });

  it('falls back to administrative area label instead of "Unnamed Location" in new neighborhoods', () => {
    const result = formatAddress(
      makePlace({
        name: '6FX9+3M',
        subregion: 'Ibeju-Lekki',
        city: 'Lagos',
      }) as Parameters<typeof formatAddress>[0],
    );
    expect(result).toBe('Near Ibeju-Lekki, Lagos');
  });

  it('falls back to concise coordinate label when all fields are empty and coords are provided', () => {
    const result = formatAddress(makePlace() as Parameters<typeof formatAddress>[0], {
      latitude: 6.45312,
      longitude: 3.54128,
    });
    expect(result).toBe('Pinned Area (6.4531, 3.5413)');
  });

  it('returns "Location unavailable" when neither place fields nor coords exist', () => {
    const result = formatAddress(makePlace() as Parameters<typeof formatAddress>[0]);
    expect(result).toBe('Location unavailable');
  });
});

describe('resolveAddressFromGeocode', () => {
  it('merges missing fields from secondary geocode results', () => {
    const first = makePlace({ name: '6FR+9G', city: 'Lagos' });
    const second = makePlace({ district: 'Lekki Phase 1', street: 'Admiralty Way', city: 'Lagos' });
    const result = resolveAddressFromGeocode(
      [first, second] as Parameters<typeof resolveAddressFromGeocode>[0],
    );
    expect(result).toBe('Admiralty Way, Lekki Phase 1, Lagos');
  });

  it('returns coordinate label when geocode array is empty', () => {
    expect(
      resolveAddressFromGeocode([], { latitude: 9.0765, longitude: 7.3986 }),
    ).toBe('Pinned Area (9.0765, 7.3986)');
  });
});

describe('formatCoordinateLabel & getDistanceMeters', () => {
  it('returns "Location unavailable" for missing coordinates', () => {
    expect(formatCoordinateLabel(null)).toBe('Location unavailable');
  });

  it('returns 0 for identical coordinates', () => {
    expect(getDistanceMeters(6.5244, 3.3792, 6.5244, 3.3792)).toBe(0);
  });

  it('calculates distance accurately across Lagos (~20km)', () => {
    const dist = getDistanceMeters(6.4281, 3.4219, 6.5966, 3.3431);
    expect(dist).toBeGreaterThan(19000);
    expect(dist).toBeLessThan(23000);
  });
});
