import { useState, useCallback, useRef, useMemo } from 'react';
import * as Location from 'expo-location';
import { Region } from 'react-native-maps';
import MapView from 'react-native-maps';
import { formatCoordinateLabel, resolveAddressFromGeocode } from '../utils/location';

export function useReportLocation() {
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [address, setAddress] = useState('Fetching location...');
  const [locationDetails, setLocationDetails] = useState('');
  const [isFullScreenMap, setIsFullScreenMap] = useState(false);
  const mapRef = useRef<MapView>(null);

  const fetchCurrentLocation = useCallback(async () => {
    try {
      setAddress('Locating you...');
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setAddress('Location permission denied');
        return;
      }
      
      const highPromise = Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null);
      const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 7000));
      let loc =
        (await Promise.race([highPromise, timeoutPromise])) ??
        (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      setLocation(loc);
      
      mapRef.current?.animateToRegion({
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
        latitudeDelta: 0.005,
        longitudeDelta: 0.005,
      }, 500);

      try {
        let geocode = await Location.reverseGeocodeAsync(loc.coords);
        setAddress(resolveAddressFromGeocode(geocode, loc.coords));
      } catch {
        setAddress(formatCoordinateLabel(loc.coords));
      }
    } catch {
      setAddress('Failed to find location');
    }
  }, []);

  const handleRegionChangeComplete = useCallback(async (region: Region) => {
    try {
      setLocation(prev => prev ? {
        ...prev,
        coords: {
          ...prev.coords,
          latitude: region.latitude,
          longitude: region.longitude
        }
      } : {
        coords: {
          latitude: region.latitude,
          longitude: region.longitude,
          altitude: null,
          accuracy: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: Date.now(),
      });
      
      setAddress('Fetching location...');
      try {
        let geocode = await Location.reverseGeocodeAsync({
          latitude: region.latitude,
          longitude: region.longitude
        });
        setAddress(
          resolveAddressFromGeocode(geocode, {
            latitude: region.latitude,
            longitude: region.longitude,
          }),
        );
      } catch {
        setAddress(
          formatCoordinateLabel({
            latitude: region.latitude,
            longitude: region.longitude,
          }),
        );
      }
    } catch {
      setAddress(
        formatCoordinateLabel({
          latitude: region.latitude,
          longitude: region.longitude,
        }),
      );
    }
  }, []);

  const geocodeAddress = useCallback(async (text: string) => {
    if (text.trim().length > 3) {
      try {
        const geocodeResult = await Location.geocodeAsync(text);
        if (geocodeResult && geocodeResult.length > 0) {
          const { latitude, longitude } = geocodeResult[0];
          setLocation(prev => prev ? {
            ...prev,
            coords: {
              ...prev.coords,
              latitude,
              longitude
            }
          } : {
            coords: {
              latitude,
              longitude,
              altitude: null,
              accuracy: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
            },
            timestamp: Date.now(),
          });
          mapRef.current?.animateToRegion({
            latitude,
            longitude,
            latitudeDelta: 0.005,
            longitudeDelta: 0.005,
          }, 500);
        }
      } catch {
        // Geocoding failed, leave as is
      }
    }
  }, []);

  const clearLocation = useCallback(() => {
    setLocation(null);
    setAddress('Fetching location...');
    setLocationDetails('');
  }, []);

  return useMemo(() => ({
    location,
    setLocation,
    address,
    setAddress,
    locationDetails,
    setLocationDetails,
    isFullScreenMap,
    setIsFullScreenMap,
    mapRef,
    fetchCurrentLocation,
    handleRegionChangeComplete,
    geocodeAddress,
    clearLocation,
  }), [
    location,
    address,
    locationDetails,
    isFullScreenMap,
    fetchCurrentLocation,
    handleRegionChangeComplete,
    geocodeAddress,
    clearLocation,
  ]);
}
