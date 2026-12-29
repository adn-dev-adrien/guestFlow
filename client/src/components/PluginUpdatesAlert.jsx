/**
 * PluginUpdatesAlert — the home card of the plugin updates (specs/plugins/plugin-updates-signalled.md rules 4–5), the
 * subject `plugin-updates`: « Voir » opens the panel, « Plus tard » postpones exactly the versions it names.
 */
import React from 'react';
import AttentionCard from './AttentionCard';
import { settingsApi } from '../services/settingsApi';
import { OPEN_UPDATES_EVENT } from '../constants/appEvents';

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
