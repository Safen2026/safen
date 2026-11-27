import React, { createContext, useContext } from 'react';
import {
  useNotificationsState,
  type AppNotification,
  type NotificationsContextValue,
} from '../hooks/useNotifications';

export type { AppNotification, NotificationsContextValue };

const NotificationsContext = createContext<NotificationsContextValue | undefined>(undefined);

/**
 * Provides a single shared notification stream (Realtime + deduplicated poll + AppState)
 * so Header and CommunityAlertBanner never duplicate subscriptions, network polls, or banners.
 */
export const NotificationsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const value = useNotificationsState();

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
};

export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext);
  if (context === undefined) {
    throw new Error('useNotifications must be used within a NotificationsProvider');
  }
  return context;
}
