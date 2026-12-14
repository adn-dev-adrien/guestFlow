/**
 * SupportSessionBar — the red bar « Session support — <expiry> » pinned to the bottom of every page
 * of a support session (clear of the app bar and the sticky action bars), so a screenshot is never
 * mistaken for the customer's own
 * (specs/hosting/hosting-h2-account-security.md rule 16). It also reports each page the support opens to
 * the access log (rule 15). Renders nothing outside a support session.
 */
import React, { useEffect } from 'react';
import { Box, Button } from '@mui/material';
import { useLocation } from 'react-router';
import { settingsApi } from '../services/settingsApi';
import { useAuth } from '../hooks/useAuth';

const expiryLabel = (iso) => new Date(iso).toLocaleString('fr-FR', {
  timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

export const SUPPORT_BAR_HEIGHT = 36;

export default function SupportSessionBar() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const session = user && user.supportSession;

  useEffect(() => {
    if (!session) return;
    settingsApi.logSupportPage(`${location.pathname}${location.search}`).catch(() => {});
  }, [session, location.pathname, location.search]);

  if (!session) return null;
  return (
    <Box
      role="status"
      data-testid="support-session-bar"
      sx={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: (t) => t.zIndex.drawer + 2,
        minHeight: SUPPORT_BAR_HEIGHT,
        // Clear of the home indicator on a phone (specs/hosting/hosting-h2-account-security.md rule 16).
        boxSizing: 'content-box',
        pb: 'env(safe-area-inset-bottom, 0px)',
        bgcolor: 'error.main',
        color: 'error.contrastText',
        fontWeight: 700,
        fontSize: 14,
        pl: 'max(16px, env(safe-area-inset-left, 0px))',
        pr: 'max(16px, env(safe-area-inset-right, 0px))',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1,
      }}
    >
      <span>{`Session support — jusqu’au ${expiryLabel(session.expiresAt)}`}</span>
      <Button size="small" color="inherit" variant="outlined" onClick={logout} sx={{ minHeight: 28, py: 0, '@media (pointer: coarse)': { minHeight: 44 } }}>Quitter</Button>
    </Box>
  );
}
