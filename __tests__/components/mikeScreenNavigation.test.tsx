/**
 * Real expo-router navigation around Mike's screen, with stand-in screens:
 * - Mike's screen is a stack route above the tabs, so it mounts afresh on every visit
 *   (useMikeAccess checks once per mount).
 * - A form opened from Mike goes back to the tab that is already open underneath, and
 *   that tab's useFocusEffect fires, which is where Contacts/Home/Report take prefills.
 */
import React, { useCallback, useEffect } from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Stack, Tabs, router, useFocusEffect, useRouter } from 'expo-router';
// expo-router/testing-library imports a jest 29 path (expect/build/matchers) that jest 30
// no longer has, so this file renders ExpoRoot with the library's in-memory routes itself.
import { ExpoRoot } from 'expo-router/build/ExpoRoot';
import { getMockContext } from 'expo-router/build/testing-library/mock-config';
import { runAction } from '../../src/lib/mikeActions';
import { clearPrefills, takePrefill } from '../../src/lib/prefill';

jest.mock('../../src/utils/emergencyDial', () => ({ dialEmergencyNumber: jest.fn() }));

jest.setTimeout(30000);

jest.mock('expo-linking', () => ({
  ...jest.requireActual('expo-linking'),
  createURL: (path: string) => `safen://${path}`,
  resolveScheme: () => 'safen',
  addEventListener: () => ({ remove() {} }),
}));

function renderRouter(context: Record<string, React.ComponentType>, initialUrl = '/') {
  process.env.EXPO_ROUTER_IMPORT_MODE = 'sync';
  return render(<ExpoRoot context={getMockContext(context)} location={initialUrl} />);
}

const log: string[] = [];

function makeTab(name: string, take?: () => unknown) {
  return function TabScreen() {
    useFocusEffect(
      useCallback(() => {
        const taken = take?.();
        log.push(taken ? `focus:${name}:${JSON.stringify(taken)}` : `focus:${name}`);
      }, []),
    );
    return <Text>{`screen:${name}`}</Text>;
  };
}

function MikeStub() {
  const nav = useRouter();
  useEffect(() => {
    log.push('mount:mike');
    return () => {
      log.push('unmount:mike');
    };
  }, []);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        onPress={() => runAction({ type: 'add_contact', name: 'Ada', relationship: 'Friend', phone: null }, nav)}
      >
        <Text>contact form</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => runAction({ type: 'start_check_in', destination: 'Ikeja', minutes: 30 }, nav)}
      >
        <Text>check-in form</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          runAction({ type: 'draft_report', category: 'fire', details: 'Smoke', last_seen_at: null, police_reference: null }, nav)
        }
      >
        <Text>report form</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => runAction({ type: 'share_trip', contact_name: 'Tunde' }, nav)}
      >
        <Text>trip share</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => runAction({ type: 'open_screen', screen: 'helplines' }, nav)}
      >
        <Text>helplines screen</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => runAction({ type: 'open_screen', screen: 'updates' }, nav)}
      >
        <Text>updates screen</Text>
      </Pressable>
    </>
  );
}

const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': () => <Tabs screenOptions={{ headerShown: false }} />,
  '(tabs)/index': makeTab('home', () => takePrefill('checkIn')),
  '(tabs)/contacts': makeTab('contacts', () => takePrefill('contact') ?? takePrefill('shareTrip')),
  '(tabs)/helplines': makeTab('helplines'),
  '(tabs)/updates': makeTab('updates'),
  '(tabs)/report': makeTab('report', () => takePrefill('report')),
  mike: MikeStub,
};

const count = (entry: string) => log.filter((l) => l === entry).length;

beforeEach(() => {
  log.length = 0;
  clearPrefills();
});

describe("Mike's screen in the navigator", () => {
  it('mounts afresh on every visit and unmounts when the user goes back', async () => {
    await renderRouter(routes);
    await act(() => router.push('/mike'));
    expect(count('mount:mike')).toBe(1);
    await act(() => router.back());
    expect(count('unmount:mike')).toBe(1);
    await act(() => router.push('/mike'));
    expect(count('mount:mike')).toBe(2);
  });

  it.each([
    ['contact form', 'contacts', { name: 'Ada', relationship: 'Friend', phone: '' }],
    ['check-in form', 'home', { destination: 'Ikeja', minutes: 30 }],
    ['report form', 'report', { category: 'fire', details: 'Smoke', lastSeenAt: null, policeReference: null }],
    ['trip share', 'contacts', { contactName: 'Tunde' }],
    ['helplines screen', 'helplines', null],
    ['updates screen', 'updates', null],
  ])('the %s goes back to the open tabs and the %s tab takes the prefill on focus', async (button, tab, value) => {
    await renderRouter(routes);
    await act(() => router.push('/mike'));
    log.length = 0;
    await fireEvent.press(screen.getByText(button));
    await act(async () => {});
    expect(log).toContain('unmount:mike');
    expect(log).toContain(value === null ? `focus:${tab}` : `focus:${tab}:${JSON.stringify(value)}`);
    // Only one tab navigator: no second Home mounted on top of the first.
    expect(screen.getAllByText(`screen:${tab}`)).toHaveLength(1);
    // Mike's screen comes back fresh next time.
    await act(() => router.push('/mike'));
    expect(count('mount:mike')).toBe(1);
  });
});

describe('route registration', () => {
  const layout = readFileSync(join(__dirname, '../../app/_layout.tsx'), 'utf8');
  it('registers mike as a plain stack screen, never a modal or form sheet', () => {
    expect(layout).toMatch(/<Stack\.Screen name="mike"/);
    expect(layout).not.toMatch(/presentation/);
    expect(layout).not.toMatch(/formSheet/);
  });
});
