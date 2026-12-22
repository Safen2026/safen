import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, AppState, AppStateStatus } from 'react-native';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import type { ThemeColors } from '../constants/Theme';
import { useTheme } from '../context/ThemeContext';

// expo-battery is optional — we gracefully degrade if not installed
let Battery: typeof import('expo-battery') | null = null;
try { Battery = require('expo-battery'); } catch {}

// ── Types ────────────────────────────────────────────────────────────────────
type GPSStatus   = 'on' | 'off' | 'unknown';
type NetStatus   = 'strong' | 'weak' | 'none' | 'unknown';

// ── Main component ───────────────────────────────────────────────────────────
export const ProtectionStatusCard = React.memo(() => {
  const { colors, isDark } = useTheme();
  const styles = React.useMemo(() => getStyles(colors), [colors]);

  const [gps,        setGps]        = useState<GPSStatus>('unknown');
  const [net,        setNet]        = useState<NetStatus>('unknown');
  const [battLevel,  setBattLevel]  = useState<number>(100);
  const [charging,   setCharging]   = useState<boolean>(false);
  const [hasBattery, setHasBattery] = useState<boolean>(!!Battery);

  const refresh = useCallback(async () => {
    // ── GPS ──────────────────────────────────────────────────────────────────
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      setGps(status === 'granted' ? 'on' : 'off');
    } catch {
      setGps('unknown');
    }

    // ── Network ──────────────────────────────────────────────────────────────
    try {
      const state = await Network.getNetworkStateAsync();
      if (!state.isConnected) {
        setNet('none');
      } else if (state.isInternetReachable === false) {
        setNet('weak');
      } else {
        setNet('strong');
      }
    } catch {
      setNet('unknown');
    }

    // ── Battery ──────────────────────────────────────────────────────────────
    if (Battery) {
      try {
        const [level, state] = await Promise.all([
          Battery.getBatteryLevelAsync(),
          Battery.getBatteryStateAsync(),
        ]);
        // iOS simulator often returns -1 for battery level. Fallback to 1 (100%).
        const validLevel = level < 0 ? 1 : level;
        setBattLevel(Math.round(validLevel * 100));
        setCharging(state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL);
        setHasBattery(true);
      } catch {
        setHasBattery(false);
      }
    }
  }, []);

  // Initial load + app-foreground refresh.
  // Battery level is read in refresh() via getBatteryLevelAsync — a one-shot
  // read. We deliberately do NOT use addBatteryLevelListener here: on Android,
  // the native listener fires on every micro-fluctuation during charging
  // (e.g. 72% → 73% → 72% dozens of times per minute), which floods the JS
  // bridge fast enough to make the system UI blink and crash the app.
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener('change', (s: AppStateStatus) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  // ── Derived labels ────────────────────────────────────────────────────────
  const good = isDark ? '#4ADE80' : '#107C41';
  const gpsLabel   = gps === 'on' ? 'On'   : gps === 'off' ? 'Off'  : '—';
  const gpsColor   = gps === 'on' ? good : gps === 'off' ? '#EF4444' : colors.text.secondary;

  const netLabel   = net === 'strong' ? 'Strong' : net === 'weak' ? 'Weak' : net === 'none' ? 'None'  : '—';
  const netColor   = net === 'strong' ? good : net === 'weak' ? '#F59E0B' : net === 'none' ? '#EF4444' : colors.text.secondary;

  const battColor  =
    !hasBattery ? colors.text.secondary :
    charging    ? good :
    battLevel <= 20 ? '#EF4444' :
    battLevel <= 40 ? '#F59E0B' :
    good;

  return (
    <View style={styles.card}>
      {/* GPS, Network, Battery: a label on the left and its value on the right */}
      <View style={styles.statusItem}>
        <Text style={styles.statusLabel}>GPS</Text>
        <Text style={[styles.statusValue, { color: gpsColor }]}>{gpsLabel}</Text>
      </View>
      <View style={styles.statusItem}>
        <Text style={styles.statusLabel}>Network</Text>
        <Text style={[styles.statusValue, { color: netColor }]}>{netLabel}</Text>
      </View>
      <View style={styles.statusItem}>
        <Text style={styles.statusLabel}>Battery</Text>
        <Text style={[styles.statusValue, { color: battColor }]}>
          {hasBattery ? `${battLevel}%` : '—'}
        </Text>
      </View>
    </View>
  );
});

ProtectionStatusCard.displayName = 'ProtectionStatusCard';

// ── Styles ────────────────────────────────────────────────────────────────────
const getStyles = (colors: ThemeColors) => StyleSheet.create({
  // The joined card on Home draws the background and border; this half sits inside it.
  card: {
    flex: 1,
    justifyContent: 'center',
  },
  statusItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 20,
  },
  statusLabel: {
    fontSize: 13,
    color: colors.text.secondary,
  },
  statusValue: {
    fontSize: 13,
    fontWeight: '700',
  },
});
