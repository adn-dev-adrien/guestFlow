/**
 * PluginList — the installed plugins as full-width tiles, grouped by theme, with a search and the « À configurer (n) »
 * filter (specs/plugins/plugin-updates-signalled.md rules 8, 9, 12; specs/plugins/plugins-list-detail.md rules 3–5).
 * The server sends the plugins already sorted and grouped (`group`, `groupLabel`, `badge`): this only draws them. A tile
 * is a link to the plugin's page and, beside it (never inside), the update and its notes.
 *
 * Props:
 *   plugins          object[]    installed plugins as GET /api/plugins returns them, in the server's order
 *   dotOf            (id) => ReactNode|null  the « modifié » / « refusé » dot of a plugin with a draft, in place of its state
 *   keywordsOf       (id) => string[]        the words a plugin brings to the search
 *   onAdd?           () => void  « Ajouter un plugin » (omitted where the operator manages the plugins)
 *   manageable?      boolean     updates are offered only where the administrator manages the plugins
 *   busyId?          string|null the plugin being updated, '*' for all: one update at a time
 *   errors?          { [id]: string }  the refusal of the last attempt
 *   onUpdate         (plugin) => void
 */
import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Box, Button, Card, Chip, CircularProgress, ListItemButton, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ExtensionIcon from '@mui/icons-material/Extension';
import SearchField from './SearchField';
import StatusBadge from './StatusBadge';
import EmptyState from './EmptyState';
import PluginIcon from './PluginIcon';
import UpdateActions, { offeredUpdate } from './UpdateActions';

const chevron = { color: 'text.secondary', flex: 'none' };

function PluginTile({ plugin, dot, manageable, busyId, error, onUpdate }) {
  const update = offeredUpdate(plugin, manageable);
  const installable = Boolean(update && update.installable);
  return (
    <Card component="li" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 0.5 }}>
      <ListItemButton
        component={RouterLink}
        to={`/parametres/plugins/${plugin.id}`}
        sx={{ flex: { xs: '1 1 100%', sm: '1 1 240px' }, minWidth: 0, minHeight: 64, gap: 1.5, px: { xs: 1.5, sm: 2 }, borderRadius: 1 }}
      >
        <Box sx={(t) => ({ flex: 'none', width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: t.palette.action.hover, color: 'primary.main', opacity: plugin.state === 'inactive' ? 0.6 : 1 })}>
          <PluginIcon name={plugin.icon} fontSize="small" />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="span" sx={{ display: 'block', fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{plugin.name}</Typography>
          <Box component="span" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mt: 0.5 }}>
            {plugin.version && (
              <Typography component="span" variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{plugin.version}</Typography>
            )}
            {update && <StatusBadge status="info" label={update.version} />}
            {dot || (plugin.badge && <StatusBadge status={plugin.badge.tone} label={plugin.badge.label} />)}
          </Box>
        </Box>
        {!installable && <ChevronRightIcon fontSize="small" aria-hidden sx={chevron} />}
      </ListItemButton>
      {installable && (
        <UpdateActions
          name={plugin.name}
          notes={update.changelog}
          newsSx={{ ml: { xs: 1, sm: 0 }, mb: { xs: 1.5, sm: 0 } }}
          notesSx={{ px: 2, pb: 1.5 }}
          action={(
            <Button
              variant="outlined"
              onClick={() => onUpdate(plugin)}
              disabled={busyId !== null}
              aria-label={`Mettre à jour ${plugin.name}`}
              sx={{ minHeight: 44, flex: { xs: 1, sm: 'none' }, mr: 1.5, mb: { xs: 1.5, sm: 0 } }}
            >
              {busyId === plugin.id ? <CircularProgress size={18} color="inherit" /> : 'Mettre à jour'}
            </Button>
          )}
        />
      )}
      {installable && <ChevronRightIcon fontSize="small" aria-hidden sx={{ ...chevron, display: { xs: 'none', sm: 'block' }, mr: 1.5, order: 1 }} />}
      {error && <Typography role="alert" variant="body2" color="error" sx={{ flexBasis: '100%', px: 2, pb: 1.5, fontWeight: 600, order: 3 }}>{error}</Typography>}
    </Card>
  );
}

export default function PluginList({ plugins, dotOf, keywordsOf, onAdd, manageable = false, busyId = null, errors = {}, onUpdate }) {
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
          {shown.map((plugin, i) => (i === 0 || shown[i - 1].group !== plugin.group) && (
            <React.Fragment key={plugin.group || plugin.id}>
              <Typography variant="panelLabel" component="h2" sx={{ px: 0.5, pt: i === 0 ? 0 : 2, pb: 1, display: 'block' }}>
                {plugin.groupLabel}
              </Typography>
              <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 1 }}>
                {shown.filter((p) => p.group === plugin.group).map((p) => (
                  <PluginTile
                    key={p.id}
                    plugin={p}
                    dot={dotOf(p.id)}
                    manageable={manageable}
                    busyId={busyId}
                    error={errors[p.id]}
                    onUpdate={onUpdate}
                  />
                ))}
              </Box>
            </React.Fragment>
          ))}
        </nav>
      )}
    </Box>
  );
}
