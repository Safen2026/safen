import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';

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
 * Formats an Expo LocationGeocodedAddress into a human-readable, user-friendly string.
 * It filters out unwanted plus codes (e.g. 6FR+9G) and handles missing fields gracefully.
 */
export function formatAddress(place: Location.LocationGeocodedAddress): string {
  let primaryName = place.street;
  if (!primaryName && place.name && !place.name.includes('+')) {
    primaryName = place.name;
  }
  if (!primaryName) {
    primaryName = place.district || 'Unnamed Location';
  }

  const parts = [];
  if (place.streetNumber) {
    parts.push(`${place.streetNumber} ${primaryName}`);
  } else {
    parts.push(primaryName);
  }

  const secondary = place.city || place.subregion || place.region;
  if (secondary) {
    parts.push(secondary);
  }

  return parts.filter(Boolean).join(', ');
}

/**
 * Calculates distance in meters between two lat/lng pairs using the Haversine formula.
 */
export function getDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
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
