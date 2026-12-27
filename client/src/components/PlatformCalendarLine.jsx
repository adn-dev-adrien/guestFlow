/**
 * PlatformCalendarLine — one platform's iCal line: chips (commission, acompte, tourist tax, CLOSED, state), URL, status line,
 * the URL editor with its « séjours en CLOSED » switch, and the actions (edit URL, sync, disable/reactivate, remove).
 * Shared by the property's « Plateformes & iCal » tab and the grouped listing card (specs/platforms/grouped-platform-listings.md
 * rule 4); the caller owns the API calls and passes them as handlers.
 *
 * A disabled calendar greys its content (chips, URL, sync line) but not the buttons that still work; a stopped calendar
 * (`isActive = 0`, specs/platforms/ical-import-hardening.md rule 2) carries « Arrêté » and has no « Synchroniser ». The status line is the
 * server's `syncStatus` (rule 9); the engine's full sentence is its tooltip (specs/platforms/lodgify-decommission.md §3 rule 16 for the switch).
 *
 * Props: row (the server's calendar line), commission (percent or undefined), canManage, busy,
 *        onSave({ url, feedMarksStaysClosed }) -> Promise, onSync(), onToggleDisabled(), onRemove()
 */
import React, { useState } from 'react';
import { Box, Button, Chip, FormControlLabel, Stack, Switch, TextField, Tooltip, Typography } from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import ScheduleIcon from '@mui/icons-material/Schedule';
import PauseCircleIcon from '@mui/icons-material/PauseCircle';
import { formatPercent } from '../utils/formatters';
import { DEFAULT_PLATFORM_COLOR, formatPlatformLabel } from '../constants/platforms';

const TAX_SHORT = {
  platform: 'Taxe : reversée par la plateforme',
  platform_reversed: 'Taxe : encaissée par la plateforme, reversée par vous',
  owner: 'Taxe : encaissée à l’arrivée',
};

const STATUS_ICON = {
  manual: { Icon: null },
  stopped: { Icon: PauseCircleIcon, color: 'text.disabled' },
  error: { Icon: ErrorIcon, color: 'error.main' },
  never: { Icon: ScheduleIcon, color: 'text.disabled' },
  success: { Icon: CheckCircleIcon, color: 'success.main' },
};

// specs/platforms/lodgify-decommission.md §3 rule 16 — Booking.com's wording, kept as the feed writes it.
const CLOSED_LABEL = 'Séjours en « CLOSED »';
const CLOSED_SWITCH_LABEL = 'Chaque séjour est noté « CLOSED - Not available »';

const statusOf = (row) => row.syncStatus || { tone: 'never', text: 'Jamais synchronisé', detail: '' };
const isStopped = (row) => Boolean(row.sourceId) && row.isActive === false;

export default function PlatformCalendarLine({ row, commission, canManage, busy, onSave, onSync, onToggleDisabled, onRemove }) {
  const [editing, setEditing] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [urlError, setUrlError] = useState('');
  const [closedDraft, setClosedDraft] = useState(false);
  const status = statusOf(row);
  const { Icon: StatusIcon, color: statusColor } = STATUS_ICON[status.tone] || STATUS_ICON.never;

  const saveUrl = async () => {
    const url = urlDraft.trim();
    if (url && !/^https?:\/\//i.test(url)) {
      setUrlError('Un lien complet (https://…), ou vide pour une saisie manuelle.');
      return;
    }
    await onSave({ url, feedMarksStaysClosed: closedDraft });
    setEditing(false);
  };

  return (
      <Box sx={{ borderTop: '1px solid', borderColor: 'divider', py: 1.5 }} data-testid={`platform-row-${row.platformKey}`}>
        <Box sx={row.disabled ? { opacity: 0.45, filter: 'grayscale(1)' } : undefined}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
            <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: row.color || DEFAULT_PLATFORM_COLOR, flex: '0 0 auto' }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mr: 0.5 }}>{formatPlatformLabel(row.platformLabel)}</Typography>
            {commission != null && <Chip size="small" label={formatPercent(commission, 2)} />}
            {!row.isDirect && <Chip size="small" label={`Acompte : ${row.platformTakesDeposit ? 'oui' : 'non'}`} />}
            {!row.isDirect && <Chip size="small" label={TAX_SHORT[row.touristTaxCollection] || TAX_SHORT.platform} />}
            {!row.isDirectChannel && <Chip size="small" label={`Virement ${row.payoutDueDays ?? 10} j`} />}
            {!row.isDirect && row.feedMarksStaysClosed && <Chip size="small" label={CLOSED_LABEL} data-testid={`platform-closed-${row.platformKey}`} />}
            {Boolean(row.disabled) && <Chip size="small" label="Désactivé" />}
            {isStopped(row) && <Chip size="small" label="Arrêté" data-testid={`platform-stopped-${row.platformKey}`} />}
          </Box>
          {!row.isDirect && !editing && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, wordBreak: 'break-all' }} title={row.url || ''}>
                {row.url || 'Pas d’URL iCal'}
              </Typography>
              <Tooltip title={status.detail || ''}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.25 }} data-testid={`platform-status-${row.platformKey}`}>
                  {StatusIcon && <StatusIcon fontSize="small" sx={{ color: statusColor }} />}
                  <Typography variant="caption" color="text.secondary">{status.text}</Typography>
                </Box>
              </Tooltip>
            </>
          )}
        </Box>
        {editing && (
          <Stack spacing={1} sx={{ mt: 1 }}>
            <TextField
              size="small"
              fullWidth
              autoFocus
              label="URL iCal"
              value={urlDraft}
              onChange={(e) => { setUrlDraft(e.target.value); setUrlError(''); }}
              placeholder="https://…"
              error={Boolean(urlError)}
              helperText={urlError || 'Vide = saisie manuelle (pas de synchronisation iCal).'}
            />
            <FormControlLabel
              control={<Switch checked={closedDraft} onChange={(e) => setClosedDraft(e.target.checked)} />}
              label={CLOSED_SWITCH_LABEL}
              sx={{ minHeight: 44 }}
            />
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button size="small" variant="contained" onClick={() => saveUrl()} disabled={busy}>Enregistrer</Button>
              <Button size="small" onClick={() => setEditing(false)} disabled={busy}>Annuler</Button>
            </Box>
          </Stack>
        )}
        {!editing && (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}>
            {!row.isDirect && (
              <Button size="small" variant="outlined" onClick={() => { setEditing(true); setUrlDraft(row.url || ''); setUrlError(''); setClosedDraft(Boolean(row.feedMarksStaysClosed)); }} disabled={!canManage || busy}>
                Modifier l&apos;URL
              </Button>
            )}
            {row.url && row.sourceId && !isStopped(row) && (
              <Tooltip title={row.disabled ? 'Calendrier à réactiver pour le synchroniser' : ''}>
                <span>
                  <Button size="small" variant="outlined" startIcon={<SyncIcon />} onClick={() => onSync()} disabled={!canManage || busy || row.disabled}>
                    Synchroniser
                  </Button>
                </span>
              </Tooltip>
            )}
            <Button
              size="small"
              variant={row.disabled ? 'contained' : 'outlined'}
              onClick={() => onToggleDisabled()}
              disabled={!canManage || busy}
            >
              {row.disabled ? 'Réactiver' : 'Désactiver'}
            </Button>
            {row.sourceId && !row.isBuiltIn && (
              <Button size="small" variant="outlined" color="error" onClick={() => onRemove()} disabled={!canManage || busy}>
                Retirer
              </Button>
            )}
          </Box>
        )}
      </Box>
  );
}
