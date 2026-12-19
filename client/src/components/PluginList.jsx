/**
 * PluginList — the installed plugins, grouped by theme, with a search and the « À configurer (n) » filter
 * (specs/plugins/plugins-list-detail.md rules 3–5). The server sends the plugins already sorted and grouped
 * (`group`, `groupLabel`, `badge`): this only draws them.
 *
 * Props:
 *   plugins          object[]    installed plugins as GET /api/plugins returns them, in the server's order
 *   selectedId       string|null the open plugin
 *   dotOf            (id) => ReactNode|null  the « modifié » / « refusé » dot of a plugin with a draft, in place of its state
 *   keywordsOf       (id) => string[]        the words a plugin brings to the search
 *   onAdd?           () => void  « Ajouter un plugin » (omitted where the operator manages the plugins)
 */
import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Box, Button, Chip, List, ListItemButton, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ExtensionIcon from '@mui/icons-material/Extension';
import SearchField from './SearchField';
import StatusBadge from './StatusBadge';
import EmptyState from './EmptyState';
import PluginIcon from './PluginIcon';

export default function PluginList({ plugins, selectedId, dotOf, keywordsOf, onAdd }) {
  const [query, setQuery] = useState('');
  const [onlyToConfigure, setOnlyToConfigure] = useState(false);
  const toConfigure = plugins.filter((p) => p.setup && p.setup.needed).length;
  const filtering = onlyToConfigure && toConfigure > 0;
  const q = query.trim().toLowerCase();
  const shown = plugins
    .filter((p) => !filtering || (p.setup && p.setup.needed))
    .filter((p) => !q || [p.name, ...keywordsOf(p.id)].some((word) => String(word).toLowerCase().includes(q)));

  let empty = null;
  if (!plugins.length) empty = { message: 'Aucun plugin installé.', actionLabel: onAdd ? 'Ajouter un plugin' : undefined, onAction: onAdd, title: 'Aucun plugin installé' };
  else if (!shown.length) empty = { message: 'Aucun plugin ne correspond.' };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, minWidth: 0 }}>
      {onAdd && plugins.length > 0 && (
        <Button variant="outlined" startIcon={<AddIcon />} onClick={onAdd} sx={{ minHeight: 44, alignSelf: 'flex-start' }}>
          Ajouter un plugin
        </Button>
      )}
      {plugins.length > 0 && (
        <SearchField value={query} onChange={setQuery} label="Chercher un plugin" clearLabel="Effacer la recherche" sx={{ width: '100%' }} />
      )}
      {toConfigure > 0 && (
        <Chip
          label={`À configurer (${toConfigure})`}
          color={filtering ? 'primary' : 'default'}
          variant={filtering ? 'filled' : 'outlined'}
          onClick={() => setOnlyToConfigure((v) => !v)}
          aria-pressed={filtering}
          sx={{ minHeight: 44, borderRadius: '22px', alignSelf: 'flex-start', fontWeight: 600 }}
        />
      )}
      {empty ? (
        <EmptyState icon={<ExtensionIcon />} py={3} {...empty} />
      ) : (
        <nav aria-label="Plugins installés">
          {shown.map((plugin, i) => {
            const dot = dotOf(plugin.id);
            const heading = i === 0 || shown[i - 1].group !== plugin.group;
            return (
              <React.Fragment key={plugin.id}>
                {heading && (
                  <Typography variant="panelLabel" component="h2" sx={{ px: 1.5, pt: i === 0 ? 0 : 2, pb: 0.5, display: 'block' }}>
                    {plugin.groupLabel}
                  </Typography>
                )}
                <List disablePadding>
                  <ListItemButton
                    component={RouterLink}
                    to={`/parametres/plugins/${plugin.id}`}
                    selected={plugin.id === selectedId}
                    aria-current={plugin.id === selectedId ? 'page' : undefined}
                    sx={{ minHeight: 48, gap: 1.5, borderRadius: 1 }}
                  >
                    <Box sx={(t) => ({ flex: 'none', width: 32, height: 32, borderRadius: 1, display: 'grid', placeItems: 'center', bgcolor: t.palette.action.hover, color: 'primary.main' })}>
                      <PluginIcon name={plugin.icon} fontSize="small" />
                    </Box>
                    <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{plugin.name}</Typography>
                    {dot || (plugin.badge && <StatusBadge status={plugin.badge.tone} label={plugin.badge.label} />)}
                  </ListItemButton>
                </List>
              </React.Fragment>
            );
          })}
        </nav>
      )}
    </Box>
  );
}
