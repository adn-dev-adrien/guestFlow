/**
 * usePluginUpdate — the update of one or all plugins and the wait for the restart it causes, shared by the Plugins page
 * and the « Mises à jour » panel (specs/plugins/plugin-updates-signalled.md rules 3, 10;
 * specs/plugins/plugins-phase-4-registry.md rules 13, 32).
 *
 * Params (tests only): onReload(to?) — what « reload » means (default: window.location.assign(to), or reload without
 * `to`); pollMs — the restart poll interval; restartTimeoutMs — how long before the wait says it is long.
 *
 * Returns:
 *   update(targets, { all?, version? })  targets: [{ id, name, version }] (the version expected). Asks first when the
 *                                        page holds an unsaved draft. Resolves 'cancelled', 'restarting' (restart or
 *                                        reload under way) or 'done'; rejects with the server's refusal.
 *   follow(call, { to?, timed?, targets?, discard? })  runs a lifecycle call and takes over its restart or reload:
 *                                        true when it did. `timed` reads the start time before the call.
 *   overlay                              the « Redémarrage en cours » screen, to render once
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Backdrop, Button, CircularProgress, Typography } from '@mui/material';
import { useAppDialogs } from '../components/DialogProvider';
import { pluginsApi } from '../services/pluginsApi';
import { settingsApi } from '../services/settingsApi';
import { rememberUpdate } from './useUpdatedToast';

const RESTART_POLL_MS = 1500;
const RESTART_TIMEOUT_MS = 90_000;
const reloadPage = (to) => (to ? window.location.assign(to) : window.location.reload());
const startTime = () => settingsApi.getRuntimeVersion().then((v) => v.startedAt).catch(() => null);

// Every page with a draft warns on `beforeunload` (useDirtyFormGuard, useUnsavedGuard, the property sheet): asking
// them is how the application knows the page is dirty.
const hasUnsavedDraft = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

export default function usePluginUpdate({ onReload = reloadPage, pollMs = RESTART_POLL_MS, restartTimeoutMs = RESTART_TIMEOUT_MS } = {}) {
  const { confirm } = useAppDialogs();
  const [restarting, setRestarting] = useState(null);
  const [restartLate, setRestartLate] = useState(false);

  const leave = useCallback(({ to, targets, discard }) => {
    if (targets) rememberUpdate(targets);
    // The draft was given up before the update: the browser does not ask a second time.
    if (discard) window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), { capture: true, once: true });
    onReload(to);
  }, [onReload]);

  // Phase 4 rule 13 — after an update the process restarts: wait until it answers with a new start time.
  // When the start time before the update could not be read, the old process may still be the one
  // answering: wait until the server has been seen down, or until the wait was retried (rule 32).
  // Rule 32 — past `restartTimeoutMs` the wait says so and offers to try again.
  useEffect(() => {
    if (!restarting || restartLate) return undefined;
    let stop = false;
    let sawDown = false;
    const since = Date.now();
    const tick = async () => {
      if (stop) return;
      const now = await startTime();
      if (stop) return;
      if (!now) sawDown = true;
      const back = restarting.startedAt
        ? Boolean(now) && now !== restarting.startedAt
        : Boolean(now) && (sawDown || restarting.retried);
      if (back) { leave(restarting); return; }
      if (Date.now() - since > restartTimeoutMs) { setRestartLate(true); return; }
      setTimeout(tick, pollMs);
    };
    const first = setTimeout(tick, pollMs);
    return () => { stop = true; clearTimeout(first); };
  }, [restarting, restartLate, leave, pollMs, restartTimeoutMs]);

  const follow = async (call, { to, timed = false, targets, discard = false } = {}) => {
    const startedAt = timed ? await startTime() : null;
    const result = await call();
    if (result && result.restarting) { setRestarting({ startedAt, to, targets, discard }); return true; }
    if (result && result.reload) { leave({ to, targets, discard }); return true; }
    return false;
  };

  const update = async (targets, { all = false, version } = {}) => {
    const discard = hasUnsavedDraft();
    if (discard && !(await confirm({
      title: 'Modifications non enregistrées',
      message: 'La mise à jour redémarre GuestFlow : elles seront perdues.',
      confirmLabel: 'Mettre à jour',
      cancelLabel: 'Annuler',
    }))) return 'cancelled';
    const id = targets[0] && targets[0].id;
    const call = () => {
      if (all) return pluginsApi.updateAllPlugins();
      return version ? pluginsApi.updatePlugin(id, { version }) : pluginsApi.updatePlugin(id);
    };
    return (await follow(call, { timed: true, targets, discard })) ? 'restarting' : 'done';
  };

  // Drawn only while it is needed: the panel and the page both hold one.
  const overlay = restarting && (
    <Backdrop open sx={(t) => ({ zIndex: t.zIndex.modal + 1, color: '#fff', flexDirection: 'column', gap: 2 })}>
      {restartLate ? (
        <>
          <Typography variant="sectionHeader" component="p">Le redémarrage est plus long que prévu.</Typography>
          <Button variant="contained" onClick={() => { setRestarting((r) => ({ ...r, retried: true })); setRestartLate(false); }} sx={{ minHeight: 44 }}>Réessayer</Button>
        </>
      ) : (
        <>
          <CircularProgress color="inherit" />
          <Typography variant="sectionHeader" component="p">Redémarrage en cours</Typography>
        </>
      )}
    </Backdrop>
  );

  return { update, follow, overlay };
}
