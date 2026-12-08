import { useCallback, useEffect, useRef, useState, useMemo, useContext } from 'react';
import { AppState } from 'react-native';
import { RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { contactEvents, radarEvents } from '../lib/events';
import { Notifications, isExpoGo } from '../lib/expoNotifications';
import { NotificationsProvider, useNotifications } from '../context/NotificationsContext';

export { NotificationsProvider, useNotifications };

export type AppNotification = {
  id: string;
  type: 'sos' | 'medical' | 'police' | 'fire' | 'report'
       | 'contact_added' | 'ping' | 'ping_ack'
       | 'check_in_missed' | 'check_in_reminder' | 'check_in_deadline'
       | 'sos_ack';
  title: string;
  body: string;
  sender_name: string | null;
  sender_id: string | null;
  alert_id: string | null;
  report_id: string | null;
  latitude: number | null;
  longitude: number | null;
  is_read: boolean;
  is_community_broadcast: boolean;
  created_at: string;
};

export interface NotificationsContextValue {
  notifications: AppNotification[];
  loading: boolean;
  unreadCount: number;
  refetch: () => Promise<void>;
  markAllRead: () => Promise<void>;
  removeNotification: (id: string) => Promise<void>;
}

/**
 * Shallow-equality check for the fetched notifications list so idle 8s polling
 * causes zero React state updates and zero child re-renders when nothing changed.
 */
function hasNotificationsChanged(prev: AppNotification[], next: AppNotification[]): boolean {
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.is_read !== b.is_read ||
      a.title !== b.title ||
      a.body !== b.body ||
      a.latitude !== b.latitude ||
      a.longitude !== b.longitude
    ) {
      return true;
    }
  }
  return false;
}

export function useNotificationsState(): NotificationsContextValue {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const userIdRef = useRef<string | null>(null);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;

  const fetchNotifications = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      userIdRef.current = null;
      if (notificationsRef.current.length > 0) {
        setNotifications([]);
      }
      setLoading(false);
      return;
    }
    userIdRef.current = user.id;

    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('recipient_id', user.id)
      .order('created_at', { ascending: false })
      .limit(30);

    if (!error && data) {
      setNotifications((prev) => (hasNotificationsChanged(prev, data) ? data : prev));
    }
    setLoading(false);
  }, []);

  // Initial load
  useEffect(() => {
    void fetchNotifications();
  }, [fetchNotifications]);

  // Realtime subscription with reconnection, sign-out cleanup, and poll fallback
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let isMounted = true;

    const teardownActiveStream = () => {
      if (channel) {
        supabase.removeChannel(channel).catch(() => {});
        channel = null;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      if (!pollTimer) {
        pollTimer = setInterval(() => {
          if (AppState.currentState === 'active') {
            void fetchNotifications();
          }
        }, 8_000);
      }
    };

    function setupChannel(userId: string) {
      if (channel) {
        supabase.removeChannel(channel).catch(() => {});
        channel = null;
      }

      const handleRealtimeChange = (payload: RealtimePostgresChangesPayload<AppNotification>) => {
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as Partial<AppNotification>)?.id;
          if (oldId) {
            setNotifications((prev) => prev.filter((n) => n.id !== oldId));
          }
          return;
        }

        const row = payload.new as AppNotification;
        setNotifications((prev) => {
          if (payload.eventType === 'UPDATE') {
            return prev.map((n) => (n.id === row.id ? { ...n, ...row } : n));
          }
          return prev.some((n) => n.id === row.id) ? prev : [row, ...prev];
        });

        if (row.title === 'Request Accepted' || row.title === 'Request Declined') {
          contactEvents.emitRefresh();
        }

        if (
          row.type === 'sos' ||
          row.type === 'medical' ||
          row.type === 'police' ||
          row.type === 'fire' ||
          row.type === 'sos_ack' ||
          row.is_community_broadcast
        ) {
          radarEvents.emitRefresh();
        }

        if (payload.eventType === 'INSERT' && !isExpoGo && Notifications) {
          Notifications.scheduleNotificationAsync({
            content: {
              title: row.title,
              body: row.body,
              sound: 'default',
              data: { notificationId: row.id, type: row.type },
            },
            trigger: null,
          }).catch(() => {});
        }
      };

      channel = supabase
        .channel(`notifications:user:${userId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'notifications',
            filter: `recipient_id=eq.${userId}`,
          },
          handleRealtimeChange,
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'notifications',
            filter: `recipient_id=eq.${userId}`,
          },
          handleRealtimeChange,
        )
        .on(
          'postgres_changes',
          {
            event: 'DELETE',
            schema: 'public',
            table: 'notifications',
            filter: `recipient_id=eq.${userId}`,
          },
          handleRealtimeChange,
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            void fetchNotifications();
          }
        });
    }

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!isMounted) return;
      const user = session?.user;
      if (!user) return;
      userIdRef.current = user.id;

      setupChannel(user.id);
      startPolling();
    })();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!isMounted) return;
      const userId = session?.user?.id;
      if (userId) {
        if (userIdRef.current !== userId) {
          userIdRef.current = userId;
          setupChannel(userId);
          startPolling();
          void fetchNotifications();
        }
      } else {
        userIdRef.current = null;
        teardownActiveStream();
        setNotifications([]);
      }
    });

    const appStateSub = AppState.addEventListener('change', (state: string) => {
      if (state === 'active' && userIdRef.current) {
        void fetchNotifications();
      }
    });

    return () => {
      isMounted = false;
      teardownActiveStream();
      authListener.subscription.unsubscribe();
      appStateSub.remove();
    };
  }, [fetchNotifications]);

  const markAllRead = useCallback(async () => {
    const unreadIds = notificationsRef.current.filter((n) => !n.is_read).map((n) => n.id);
    if (unreadIds.length === 0) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .in('id', unreadIds);
    if (error) console.warn('markAllRead failed:', error.message);
  }, []);

  const removeNotification = useCallback(async (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    const { error } = await supabase.from('notifications').delete().eq('id', id);
    if (error) console.warn('removeNotification failed:', error.message);
  }, []);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.is_read).length,
    [notifications],
  );

  return useMemo(() => ({
    notifications,
    loading,
    unreadCount,
    refetch: fetchNotifications,
    markAllRead,
    removeNotification,
  }), [notifications, loading, unreadCount, fetchNotifications, markAllRead, removeNotification]);
}
