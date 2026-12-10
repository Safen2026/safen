import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';

export type Coordinates = {
  latitude: number;
  longitude: number;
};

const PLUS_CODE_REGEX = /\b[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/i;
const GENERIC_PLACEHOLDERS = new Set([
  'unnamed road',
  'unnamed street',
  'unnamed',
  'unknown road',
  'unknown',
  'null',
]);

function cleanPart(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlusCode(value: string): boolean {
  const trimmed = value.trim();
  return PLUS_CODE_REGEX.test(trimmed) || (trimmed.includes('+') && !trimmed.includes(' '));
}

function isGenericRoadPlaceholder(value: string): boolean {
  return GENERIC_PLACEHOLDERS.has(value.trim().toLowerCase());
}

function isBareNumber(value: string): boolean {
  return /^\d+[A-Za-z]?$/.test(value.trim());
}

/**
 * Formats coordinates as a concise, human-readable fallback when no map street or
 * area name exists yet (e.g., newly developed neighborhoods or offline geocoding).
 */
export function formatCoordinateLabel(coords?: Coordinates | null): string {
  if (
    !coords ||
    !Number.isFinite(coords.latitude) ||
    !Number.isFinite(coords.longitude)
  ) {
    return 'Location unavailable';
  }
  return `Pinned Area (${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)})`;
}

function extractFormattedAddressParts(place: Location.LocationGeocodedAddress): string[] {
  const formatted = cleanPart((place as { formattedAddress?: string | null }).formattedAddress);
  if (!formatted) return [];

  const countryLower = cleanPart(place.country)?.toLowerCase();
  return formatted
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const lower = part.toLowerCase();
      if (lower === 'nigeria' || (countryLower && lower === countryLower)) return false;
      if (isPlusCode(part) || isGenericRoadPlaceholder(part) || isBareNumber(part)) return false;
      return true;
    });
}

function pushUniquePart(parts: string[], candidate?: string | null): void {
  const cleaned = cleanPart(candidate);
  if (!cleaned) return;
  const lower = cleaned.toLowerCase();

  // Skip exact duplicates or values already clearly represented inside an earlier segment
  const alreadyPresent = parts.some((existing) => {
    const existingLower = existing.toLowerCase();
    return existingLower === lower || existingLower.includes(lower);
  });

  if (!alreadyPresent) {
    parts.push(cleaned);
  }
}

/**
 * Validates that a URL uses http:// or https:// before handing it to Linking,
 * preventing dangerous scheme injection (e.g. javascript:, file:), then opens it.
 */
export async function openSafeHttpUrl(
  url: string,
  onInvalidScheme?: () => void,
  onOpenError?: () => void,
): Promise<boolean> {
  const trimmed = url.trim();
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    onInvalidScheme?.();
    return false;
  }

  try {
    const canOpen = await Linking.canOpenURL(trimmed);
    if (canOpen) {
      await Linking.openURL(trimmed);
      return true;
    }
    onOpenError?.();
    return false;
  } catch {
    onOpenError?.();
    return false;
  }
}

/**
 * Opens the device's native maps app (Google Maps on Android, Apple Maps on iOS)
 * with a pin dropped at the given coordinates and an optional label.
 */
export async function openCoordinateInMaps(
  latitude: number,
  longitude: number,
  label = 'Location',
): Promise<void> {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return;
  }

  const coords = `${latitude},${longitude}`;
  const cleanLabel = label.replace(/[()]/g, '').trim() || 'Location';
  const encodedLabel = encodeURIComponent(cleanLabel);
  const url = Platform.OS === 'ios'
    ? `maps://maps.apple.com/?q=${encodedLabel}&ll=${coords}`
    : `geo:${coords}?q=${coords}(${encodedLabel})`;
  const fallback = `https://maps.google.com/?q=${coords}`;

  try {
    const canOpen = await Linking.canOpenURL(url);
    await Linking.openURL(canOpen ? url : fallback);
  } catch {
    await Linking.openURL(fallback).catch(() => {});
  }
}

/**
 * Formats an Expo LocationGeocodedAddress into a precise, human-readable string:
 * - Preserves building/house name, street number + road, neighborhood district, and LGA/city.
 * - Filters out Plus Codes (e.g. 6FR+9G) and "Unnamed Road" placeholders when better details exist.
 * - Gracefully falls back to "Near <Area>" or short GPS coordinates in new/unmapped locations.
 */
export function formatAddress(
  place: Location.LocationGeocodedAddress,
  coords?: Coordinates | null,
): string {
  const streetNumber = cleanPart(place.streetNumber);
  const rawStreet = cleanPart(place.street);
  const street = rawStreet && !isGenericRoadPlaceholder(rawStreet) ? rawStreet : null;

  const rawName = cleanPart(place.name);
  const usableName =
    rawName && !isPlusCode(rawName) && !isGenericRoadPlaceholder(rawName) && !isBareNumber(rawName)
      ? rawName
      : null;

  const district = cleanPart(place.district);
  const city = cleanPart(place.city);
  const subregion = cleanPart(place.subregion);
  const region = cleanPart(place.region);

  const parts: string[] = [];

  if (street) {
    const streetLine = streetNumber ? `${streetNumber} ${street}` : street;
    // Include building/compound/plot name when it adds detail beyond the street line
    if (
      usableName &&
      usableName.toLowerCase() !== street.toLowerCase() &&
      usableName.toLowerCase() !== streetLine.toLowerCase() &&
      !streetLine.toLowerCase().includes(usableName.toLowerCase()) &&
      usableName.toLowerCase() !== district?.toLowerCase() &&
      usableName.toLowerCase() !== city?.toLowerCase()
    ) {
      pushUniquePart(parts, usableName);
    }
    pushUniquePart(parts, streetLine);
  } else if (usableName) {
    const nameLine = streetNumber && !usableName.startsWith(streetNumber)
      ? `${streetNumber} ${usableName}`
      : usableName;
    pushUniquePart(parts, nameLine);
  }

  // Keep neighborhood/district precision even when a street is already shown
  pushUniquePart(parts, district);

  // If no structured primary fields exist yet, check Android formattedAddress segments
  if (parts.length === 0) {
    const formattedParts = extractFormattedAddressParts(place);
    if (formattedParts.length > 0) {
      for (const segment of formattedParts.slice(0, 3)) {
        pushUniquePart(parts, segment);
      }
      return parts.join(', ');
    }
  }

  const hasSpecificPrimary = parts.length > 0;

  if (hasSpecificPrimary) {
    // Prefer distinct administrative levels so we never lose the city/state when district
    // already includes a town keyword (e.g. "Lekki Phase 1" + city "Lekki" + region "Lagos")
    if (!district && city && subregion && city.toLowerCase() !== subregion.toLowerCase()) {
      pushUniquePart(parts, subregion);
    }
    const beforeCount = parts.length;
    pushUniquePart(parts, city);
    if (parts.length === beforeCount) {
      pushUniquePart(parts, subregion);
    }
    if (parts.length === beforeCount) {
      pushUniquePart(parts, region);
    }
    return parts.join(', ');
  }

  // No mapped street, landmark, or district: use administrative hierarchy (city / LGA / state)
  const areaParts: string[] = [];
  pushUniquePart(areaParts, subregion);
  pushUniquePart(areaParts, city);
  if (areaParts.length === 0) {
    pushUniquePart(areaParts, region);
  }

  if (areaParts.length > 0) {
    return `Near ${areaParts.join(', ')}`;
  }

  // Preserve literal "Unnamed Road" only if nothing else exists and no coordinates were provided
  if (rawStreet && !coords) {
    return rawStreet;
  }

  return formatCoordinateLabel(coords);
}

/**
 * Resolves the most complete human-readable address from an array of reverse-geocoding
 * results, combining richer fields across entries before formatting.
 */
export function resolveAddressFromGeocode(
  places: Location.LocationGeocodedAddress[] | null | undefined,
  coords?: Coordinates | null,
): string {
  if (!places || places.length === 0) {
    return formatCoordinateLabel(coords);
  }

  // Merge strongest fields across geocoder candidates (e.g., places[1] may have district or road)
  const first = places[0];
  const merged: Location.LocationGeocodedAddress = { ...first };

  for (const candidate of places) {
    if (!cleanPart(merged.streetNumber) && cleanPart(candidate.streetNumber)) {
      merged.streetNumber = candidate.streetNumber;
    }
    const currentStreet = cleanPart(merged.street);
    const nextStreet = cleanPart(candidate.street);
    if ((!currentStreet || isGenericRoadPlaceholder(currentStreet)) && nextStreet && !isGenericRoadPlaceholder(nextStreet)) {
      merged.street = candidate.street;
    }
    const currentName = cleanPart(merged.name);
    const nextName = cleanPart(candidate.name);
    if ((!currentName || isPlusCode(currentName)) && nextName && !isPlusCode(nextName) && !isGenericRoadPlaceholder(nextName)) {
      merged.name = candidate.name;
    }
    if (!cleanPart(merged.district) && cleanPart(candidate.district)) {
      merged.district = candidate.district;
    }
    if (!cleanPart(merged.subregion) && cleanPart(candidate.subregion)) {
      merged.subregion = candidate.subregion;
    }
    if (!cleanPart(merged.city) && cleanPart(candidate.city)) {
      merged.city = candidate.city;
    }
    if (!cleanPart(merged.region) && cleanPart(candidate.region)) {
      merged.region = candidate.region;
    }
    const mergedFormatted = cleanPart((merged as { formattedAddress?: string | null }).formattedAddress);
    const nextFormatted = cleanPart((candidate as { formattedAddress?: string | null }).formattedAddress);
    if (!mergedFormatted && nextFormatted) {
      (merged as { formattedAddress?: string | null }).formattedAddress = nextFormatted;
    }
  }

  return formatAddress(merged, coords);
}

/**
 * Calculates distance in meters between two lat/lng pairs using the Haversine formula.
 */
export function getDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371e3; // Earth radius in meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

/**
 * Samples GPS fixes briefly using BestForNavigation and returns the most accurate
 * fix (lowest `coords.accuracy`), resolving early once `desiredAccuracyMeters` is met.
 * Prevents bouncing to coarse cell-tower/Wi-Fi fixes (~100-500m off) when GPS is warming up.
 */
export async function getAccurateCurrentPosition(options?: {
  timeoutMs?: number;
  desiredAccuracyMeters?: number;
}): Promise<Location.LocationObject> {
  const timeoutMs = options?.timeoutMs ?? 6000;
  const desiredAccuracy = options?.desiredAccuracyMeters ?? 25;

  return new Promise<Location.LocationObject>((resolve, reject) => {
    let bestFix: Location.LocationObject | null = null;
    let settled = false;
    let subscription: Location.LocationSubscription | null = null;

    const finish = (fix: Location.LocationObject | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subscription?.remove();
      subscription = null;
      if (fix) {
        resolve(fix);
        return;
      }
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        .then(resolve)
        .catch(reject);
    };

    const timer = setTimeout(() => finish(bestFix), timeoutMs);

    Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        timeInterval: 500,
        distanceInterval: 0,
      },
      (loc) => {
        const acc = loc.coords.accuracy ?? Number.POSITIVE_INFINITY;
        const bestAcc = bestFix?.coords.accuracy ?? Number.POSITIVE_INFINITY;
        if (!bestFix || acc < bestAcc) {
          bestFix = loc;
        }
        if (acc <= desiredAccuracy) {
          finish(bestFix);
        }
      },
    )
      .then((sub) => {
        if (settled) {
          sub.remove();
        } else {
          subscription = sub;
        }
      })
      .catch(() => {
        if (!settled) {
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
            .then((loc) => finish(loc))
            .catch(() => finish(bestFix));
        }
      });
  });
}
