import React, { useCallback } from 'react';
import { useAlertContext } from '../context/AlertContext';
import { ActiveSOSModal } from './ActiveSOSModal';
import { showToast } from '../utils/toast';

/**
 * Owns the app's only ActiveSOSModal, and so its only emergency recording.
 * Mounted once in app/_layout.tsx, so any number of SOSButtons can share it.
 */
export const ActiveSOSHost = React.memo(() => {
  const { activeAlert, cancelAlert, broadcastScope } = useAlertContext();

  const handleCancelAlert = useCallback(async () => {
    const success = await cancelAlert();
    if (success) {
      showToast({ title: 'SOS Cancelled', subtitle: 'Your contacts have been updated.' });
    }
    return success;
  }, [cancelAlert]);

  // smsMode is always false: the offline SMS path never sets activeAlert,
  // so an open modal always belongs to an alert that was saved online.
  return (
    <ActiveSOSModal
      visible={!!activeAlert}
      alertId={activeAlert?.id || ''}
      smsMode={false}
      onCancel={handleCancelAlert}
      scope={activeAlert?.scope || broadcastScope}
    />
  );
});

ActiveSOSHost.displayName = 'ActiveSOSHost';
