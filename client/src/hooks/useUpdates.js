/**
 * The updates on offer, counted, ordered and worded by the server (specs/plugins/plugin-updates-signalled.md §4.3).
 * Read on mount, on `reload()` and after every write the app makes. Admin-only: any other session makes no call.
 */
import { useCallback, useEffect, useState } from 'react';
import { settingsApi } from '../services/settingsApi';
import { DATA_CHANGED_EVENT } from '../constants/appEvents';
import { ADMIN, userHasRole } from '../constants/roles';
import { useAuth } from './useAuth';

export default function useUpdates() {
  const { user } = useAuth();
  const isAdmin = userHasRole(user, ADMIN);
  const [updates, setUpdates] = useState(null);

  const reload = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setUpdates(await settingsApi.getUpdates());
    } catch {
      // What was shown stays: nothing to say in the shell about a failed read (edge case « Registry unreachable »).
    }
  }, [isAdmin]);

  useEffect(() => {
    reload();
    window.addEventListener(DATA_CHANGED_EVENT, reload);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, reload);
  }, [reload]);

  return { isAdmin, updates: isAdmin ? updates : null, reload };
}
