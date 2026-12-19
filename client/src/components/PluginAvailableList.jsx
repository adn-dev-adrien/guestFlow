/**
 * PluginAvailableList — the plugins that can still be installed, as cards, with a search
 * (specs/plugins/plugins-list-detail.md rule 15, « Ajouter un plugin »). « Installer » is the card's own button.
 *
 * Props:
 *   plugins     object[]  the plugins whose state is `available`, as GET /api/plugins returns them
 *   busyId      string|null   the plugin an action is running on ('*': all of them)
 *   errors      { [pluginId]: string }  the last refusal of each card
 *   onAction    (plugin, action, options?) => void
 *   scrollToId  string|null   a card brought into view once drawn (the « Voir » of an uninstall)
 */
import React, { useEffect, useState } from 'react';
import { Box, Grid } from '@mui/material';
import ExtensionIcon from '@mui/icons-material/Extension';
import PluginCard from './PluginCard';
import SearchField from './SearchField';
import EmptyState from './EmptyState';

export default function PluginAvailableList({ plugins, busyId, errors, onAction, scrollToId }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = plugins.filter((p) => !q || `${p.name} ${p.description}`.toLowerCase().includes(q));

  useEffect(() => {
    if (!scrollToId) return;
    const el = document.getElementById(`plugin-${scrollToId}`);
    if (el) el.scrollIntoView({ block: 'center' });
  }, [scrollToId, plugins]);

  return (
    <Box>
      <SearchField value={query} onChange={setQuery} label="Chercher un plugin" clearLabel="Effacer la recherche" sx={{ width: '100%', maxWidth: { md: 420 }, mb: 2 }} />
      {shown.length === 0 ? (
        <EmptyState
          icon={<ExtensionIcon />}
          message={q ? 'Aucun plugin ne correspond.' : 'Tous les plugins sont installés.'}
        />
      ) : (
        <Grid container spacing={1.5}>
          {shown.map((plugin) => (
            <Grid key={plugin.id} id={`plugin-${plugin.id}`} size={{ xs: 12, lg: 6 }}>
              <PluginCard
                plugin={plugin}
                busy={busyId === plugin.id || busyId === '*'}
                error={errors[plugin.id]}
                onAction={(action, options) => onAction(plugin, action, options)}
              />
            </Grid>
          ))}
        </Grid>
      )}
    </Box>
  );
}
