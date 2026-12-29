/**
 * « Saisie Airbnb mis à jour en 1.8.1 » after a plugin update (specs/plugins/plugin-updates-signalled.md rule 10). The
 * restart reloads the page, so what was asked is kept for the tab; the toast is said only for the plugins the server
 * really runs in that version (an update that failed to start went back to the former one by itself).
 */
import { useEffect } from 'react';
import { useToast } from '../components/DialogProvider';
import { pluginsApi } from '../services/pluginsApi';

const KEY = 'guestflow:plugins-updated';

export function rememberUpdate(targets) {
  try { sessionStorage.setItem(KEY, JSON.stringify(targets)); } catch { /* storage blocked: no toast */ }
}

function takeUpdate() {
  try {
    const targets = JSON.parse(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    return targets;
  } catch {
    return null;
  }
}

export async function announceUpdate(targets, showSuccess) {
  try {
    const list = await pluginsApi.getPlugins();
    const done = targets.filter((t) => list.some((p) => p.id === t.id && p.version === t.version));
    if (done.length === 1) showSuccess(`${done[0].name} mis à jour en ${done[0].version}`);
    if (done.length > 1) showSuccess(`${done.length} plugins mis à jour`);
  } catch {
    // Nothing checked, nothing claimed.
  }
}

export default function useUpdatedToast(enabled) {
  const { showSuccess } = useToast();
  useEffect(() => {
    if (!enabled) return;
    const targets = takeUpdate();
    if (targets) announceUpdate(targets, showSuccess);
  }, [enabled, showSuccess]);
}
