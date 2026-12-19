/**
 * IntegrationsRedirect — `/settings/integrations`, the former Intégrations page (specs/plugins/plugins-list-detail.md rule 2).
 *
 * Its three ways of naming a plugin lead to that plugin's page, the other query parameters kept: `?tab=<pluginId>`, the
 * older `#plugin-<pluginId>` anchor and the Google OAuth return `?google=…` (which names Google Agenda). With none,
 * the list.
 */
import React from 'react';
import { Navigate, useLocation } from 'react-router';
import { GOOGLE_CALENDAR } from '../../constants/plugins';

const ANCHOR_PREFIX = '#plugin-';

// A hash that does not decode is read as typed.
function anchorId(hash) {
  if (!String(hash || '').startsWith(ANCHOR_PREFIX)) return null;
  const raw = hash.slice(ANCHOR_PREFIX.length);
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export default function IntegrationsRedirect() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  const target = params.get('tab') || anchorId(hash) || (params.get('google') ? GOOGLE_CALENDAR : null);
  params.delete('tab');
  const rest = params.toString();
  return (
    <Navigate
      replace
      to={{ pathname: target ? `/parametres/plugins/${encodeURIComponent(target)}` : '/parametres/plugins', search: rest ? `?${rest}` : '' }}
    />
  );
}
