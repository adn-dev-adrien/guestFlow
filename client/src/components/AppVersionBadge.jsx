/**
 * AppVersionBadge — the one pill of the top bar that counts every update on offer and opens the « Mises à jour » panel
 * (specs/plugins/plugin-updates-signalled.md rules 1–2), and `AppVersionFooter`, the installed version at the foot of
 * the drawer (specs/planning/shell-and-home-day-first.md rule 16).
 *
 * Admin-only, like every `/api/system/*` endpoint — a non-admin session makes no call at all and gets neither.
 *
 * Unlike the dashboard subjects, the pill **ignores « Plus tard »**: postponing is about not being nagged on the
 * dashboard, not about losing the way back. The server counts nothing while a GuestFlow update runs.
 */
import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Typography } from '@mui/material';
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt';
import useAppUpdate from '../hooks/useAppUpdate';
import HeaderPill from './HeaderPill';
import useUpdates from '../hooks/useUpdates';
import useUpdatedToast from '../hooks/useUpdatedToast';
import { OPEN_UPDATES_EVENT } from '../constants/appEvents';

const UpdatesPanel = lazy(() => import('./UpdatesPanel'));

/** The installed version, muted, for the foot of the drawer. */
export function AppVersionFooter() {
  const { isAdmin, info } = useAppUpdate();
  if (!isAdmin || !info || !info.current) return null;
  return (
    <Typography
      variant="caption"
      color="text.secondary"
      data-testid="app-version-footer"
      sx={{ display: 'block', px: 2.5, py: 1.5, fontVariantNumeric: 'tabular-nums' }}
    >
      GuestFlow v{info.current}
    </Typography>
  );
}

export default function AppVersionBadge() {
  const { isAdmin, updates, reload } = useUpdates();
  const [open, setOpen] = useState(false);
  // The panel (and what it needs) is loaded the first time it is asked for.
  const [asked, setAsked] = useState(false);
  useUpdatedToast(isAdmin);

  useEffect(() => {
    if (!isAdmin) return undefined;
    const show = () => { setAsked(true); setOpen(true); reload(); };
    window.addEventListener(OPEN_UPDATES_EVENT, show);
    return () => window.removeEventListener(OPEN_UPDATES_EVENT, show);
  }, [isAdmin, reload]);

  if (!isAdmin) return null;

  return (
    <>
      {updates && updates.count > 0 && (
        <HeaderPill
          icon={<SystemUpdateAltIcon />}
          tone="primary"
          count={updates.count}
          title={updates.title}
          onClick={() => window.dispatchEvent(new CustomEvent(OPEN_UPDATES_EVENT))}
        />
      )}
      {asked && (
        <Suspense fallback={null}>
          <UpdatesPanel open={open} onClose={() => setOpen(false)} updates={updates} reload={reload} />
        </Suspense>
      )}
    </>
  );
}
