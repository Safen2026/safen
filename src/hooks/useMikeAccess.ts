import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { ACCESS_TIMEOUT_MS } from '../constants/mike';

export type MikeAccess = 'checking' | 'chat' | 'quick_help';

/**
 * Asks the server whether this person gets the chat (the `mike_access` RPC, which follows
 * app_settings.mike_mode). Anything but a clear yes, including offline, an error or no
 * answer in time, gives quick help, which always works.
 */
export function useMikeAccess(): MikeAccess {
  const [access, setAccess] = useState<MikeAccess>('checking');

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ACCESS_TIMEOUT_MS);
    });
    const call = Promise.resolve(supabase.rpc('mike_access')).then(
      (r) => r as { data: unknown; error: unknown },
      () => null,
    );
    Promise.race([call, timeout]).then((res) => {
      if (live) setAccess(res && !res.error && res.data === true ? 'chat' : 'quick_help');
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  return access;
}
