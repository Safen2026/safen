import React, { useCallback, useRef } from 'react';
import { useAlertContext } from '../context/AlertContext';
import { useSession } from '../context/SessionContext';
import { ActiveSOSModal } from './ActiveSOSModal';
import { showToast } from '../utils/toast';

/**
 * Owns the app's only ActiveSOSModal, and so its only emergency recording.
 * Mounted once in app/_layout.tsx, so any number of SOSButtons can share it.
 *
 * Opening needs a session. Once open, it stays open and recording until the
 * alert ends, even if the session is lost.
 */
export const ActiveSOSHost = React.memo(() => {
  const { activeAlert, cancelAlert, broadcastScope } = useAlertContext();
  const session = useSession();
  const hasSession = !!session;

  // With a session, only its own user's alert may open. Without one, only an
  // alert that is already open may stay.
  const openAlertIdRef = useRef<string | null>(null);
  if (!activeAlert) openAlertIdRef.current = null;
  else if (session) openAlertIdRef.current = session.user.id === activeAlert.userId ? activeAlert.id : null;
  const isOpen = !!activeAlert && openAlertIdRef.current === activeAlert.id;

  const handleCancelAlert = useCallback(async () => {
    // Without a session the server ignores the update but returns no error, so
    // cancelAlert would report success while the alert is still active.
    if (!hasSession) return false;
    const success = await cancelAlert();
    if (success) {
      showToast({ title: 'SOS Cancelled', subtitle: 'Your contacts have been updated.' });
    }
    return success;
  }, [cancelAlert, hasSession]);

  // Signed out, or another user's alert. Unmounting, not just hiding, stops the
  // recorder, which also uploads queued media and needs a session for that.
  if (!isOpen && (activeAlert || !session)) return null;

  // smsMode is always false: the offline SMS path never sets activeAlert,
  // so an open modal always belongs to an alert that was saved online.
  return (
    <ActiveSOSModal
      visible={isOpen}
      alertId={activeAlert?.id || ''}
      smsMode={false}
      onCancel={handleCancelAlert}
      scope={activeAlert?.scope || broadcastScope}
    />
  );
});

ActiveSOSHost.displayName = 'ActiveSOSHost';
