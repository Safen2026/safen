import React, { useCallback, useRef } from 'react';
import { router } from 'expo-router';
import { useAlertContext } from '../context/AlertContext';
import { useSession } from '../context/SessionContext';
import { ActiveSOSModal } from './ActiveSOSModal';
import { customAlert } from '../utils/customAlert';
import { showToast } from '../utils/toast';

/** Time for a closing modal to finish. iOS drops a modal opened before then. */
const MODAL_CLOSE_MS = 600;
const waitForModalToClose = () => new Promise<void>((resolve) => setTimeout(resolve, MODAL_CLOSE_MS));

/**
 * Owns the app's only ActiveSOSModal, and so its only emergency recording.
 * Mounted once in app/_layout.tsx, so any number of SOSButtons can share it.
 *
 * Opening needs a session. Once open, it stays open and recording until the
 * alert ends, even if the session is lost.
 */
export const ActiveSOSHost = React.memo(() => {
  const { activeAlert, cancelAlert, forgetActiveAlert, broadcastScope } = useAlertContext();
  const session = useSession();
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // With a session, only its own user's alert may open. Without one, only an
  // alert that is already open may stay.
  const openAlertIdRef = useRef<string | null>(null);
  if (!activeAlert) openAlertIdRef.current = null;
  else if (session) openAlertIdRef.current = session.user.id === activeAlert.userId ? activeAlert.id : null;
  const isOpen = !!activeAlert && openAlertIdRef.current === activeAlert.id;

  const handleCancelAlert = useCallback(async () => {
    const success = await cancelAlert();
    if (success) {
      showToast({ title: 'SOS Cancelled', subtitle: 'Your contacts have been updated.' });
    }
    return success;
  }, [cancelAlert]);

  // Signed out, the SOS cannot be cancelled and this screen covers sign-in. Close
  // the cancel dialog, then the screen, then explain. Stop if the session returns.
  const handleSignedOutCancel = useCallback(async () => {
    await waitForModalToClose();
    if (sessionRef.current) return;
    forgetActiveAlert();
    await waitForModalToClose();
    if (sessionRef.current) return;
    customAlert("You're signed out", 'Your SOS is still active. Sign in to cancel it.', undefined, { type: 'warning' });
    router.replace('/auth');
  }, [forgetActiveAlert]);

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
      onSignedOutCancel={session ? undefined : handleSignedOutCancel}
      scope={activeAlert?.scope || broadcastScope}
    />
  );
});

ActiveSOSHost.displayName = 'ActiveSOSHost';
