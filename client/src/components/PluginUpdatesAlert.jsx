/**
 * PluginUpdatesAlert — the home card of the plugin updates (specs/plugins/plugin-updates-signalled.md rules 4–5), the
 * subject `plugin-updates`: « Voir » opens the panel, « Plus tard » postpones exactly the versions it names.
 *
 * Also exports `PluginUpdatesCount`, the number on the « Plugins » entry of the settings (rule 6).
 */
import React from 'react';
import { Box } from '@mui/material';
import AttentionCard, { CountChip } from './AttentionCard';
import useUpdates from '../hooks/useUpdates';
import { settingsApi } from '../services/settingsApi';
import { OPEN_UPDATES_EVENT } from '../constants/appEvents';

export function PluginUpdatesCount() {
  const { updates } = useUpdates();
  if (!updates || !updates.pluginCount) return null;
  return (
    <Box component="span" sx={{ flex: 'none', ml: 1, display: 'inline-flex' }}>
      <CountChip severity="info" count={updates.pluginCount} />
    </Box>
  );
}

export default function PluginUpdatesAlert({ attention }) {
  return (
    <AttentionCard
      attention={attention}
      actions={[
        { label: 'Voir', onClick: () => window.dispatchEvent(new CustomEvent(OPEN_UPDATES_EVENT)) },
        // A failed postponement is not worth an error: the card simply comes back.
        { label: 'Plus tard', color: 'inherit', onClick: () => settingsApi.dismissUpdates(attention.versions).catch(() => {}) },
      ]}
    />
  );
}
