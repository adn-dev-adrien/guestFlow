import React from 'react';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';

function timeAgoFromNow(iso) {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  const diffMin = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (diffMin < 1) return 'à l’instant';
  if (diffMin < 60) return `il y a ${diffMin} min`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `il y a ${diffH} h`;
  return `il y a ${Math.round(diffH / 24)} j`;
}

// Fixed cadence (specs/settings/settings-rationalization.md rule 13) — informative only.
export default function SchoolHolidaysSyncLine({ syncState, onSync, busy }) {
  const status = syncState?.lastSyncStatus || 'never';
  const count = syncState?.lastImportedCount ?? 0;
  let text = 'Aucune mise à jour effectuée pour le moment.';
  if (status === 'success') text = `Mise à jour officielle ${timeAgoFromNow(syncState?.lastSyncAt) || 'récemment'} · ${count} période${count > 1 ? 's' : ''} importée${count > 1 ? 's' : ''}`;
  if (status === 'error') text = `Erreur lors de la dernière mise à jour : ${syncState?.lastSyncMessage || 'erreur inconnue'}.`;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.5, px: 0.25 }}>
      <Typography variant="body2" color={status === 'error' ? 'warning.text' : 'text.secondary'}>
        {text}
        <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          Automatique tous les {syncState?.syncIntervalDays ?? 60} jours, sur {syncState?.syncHorizonMonths ?? 24} mois.
        </Typography>
      </Typography>
      <Button
        onClick={onSync}
        disabled={busy}
        startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
        size="small"
        variant="text"
      >
        {busy ? 'Mise à jour…' : 'Mettre à jour maintenant'}
      </Button>
    </Box>
  );
}
