/**
 * PluginUpdatesCount — the number of plugin updates on the « Plugins » entry of the settings
 * (specs/plugins/plugin-updates-signalled.md rule 6). Draws nothing at 0, and nothing for a non-administrator.
 */
import React from 'react';
import { Box } from '@mui/material';
import { CountChip } from './AttentionCard';
import useUpdates from '../hooks/useUpdates';

export default function PluginUpdatesCount() {
  const { updates } = useUpdates();
  if (!updates || !updates.pluginCount) return null;
  return (
    <Box component="span" sx={{ flex: 'none', ml: 1, display: 'inline-flex' }}>
      <CountChip severity="info" count={updates.pluginCount} />
    </Box>
  );
}
