/**
 * The permissions screen finishes onboarding by opening the tabs. Opened from Mike
 * (?from=mike) it goes back instead, so a second set of tabs is never stacked on Mike.
 */
import { router } from 'expo-router';
import { finishPermissions } from '../../app/permissions';

jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-av', () => ({ Audio: {} }));
jest.mock('expo-notifications', () => ({}));
jest.mock('../../src/hooks/usePushNotifications', () => ({ syncPushTokenForCurrentUser: jest.fn() }));
jest.mock('../../src/components/permissions/PermissionCard', () => ({ PermissionCard: () => null }));

beforeEach(() => jest.clearAllMocks());

describe('finishPermissions', () => {
  it('opens the tabs during onboarding, as before', () => {
    finishPermissions(undefined);
    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
    expect(router.back).not.toHaveBeenCalled();
  });

  it('goes back to Mike when opened from Mike', () => {
    finishPermissions('mike');
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('opens the tabs when there is nothing to go back to', () => {
    (router.canGoBack as jest.Mock).mockReturnValueOnce(false);
    finishPermissions('mike');
    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
  });
});
