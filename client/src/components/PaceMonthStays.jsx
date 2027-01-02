/**
 * PaceMonthStays — the stays of the month tapped on « Réservations à venir, à date »
 * (specs/pricing/booking-pace-readability.md rules 7 and 10): this year and a year earlier, side by side when the
 * card holds two columns of 300 px, otherwise stacked. Titles, labels, counts and totals come from
 * `/finance/pace/:month`; only amounts are formatted here. Feature-local.
 *
 * Props:
 *   id:                string   the panel's id (the month button's `aria-controls`)
 *   stays:             { title, thisYear, lastYear } | null while loading; a list is
 *                      { label, countLabel, total, emptyText, rows: [{ id, clientName, platform, datesLabel, nightsLabel, bookedLabel, amount, amountMissing }] }
 *   error:             boolean  the request failed
 *   onRetry:           () => void
 *   onClose:           () => void
 *   onOpenReservation: (id) => void
 */
import React from 'react';
import { Box, Chip, IconButton, Tooltip, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import LoadingState from './LoadingState';
import ErrorAlert from './ErrorAlert';
import PlatformChip from './PlatformChip';
import { formatPlatformLabel } from '../constants/platforms';
import { formatCurrencyRounded } from '../utils/formatters';
import { chart as c } from '../utils/chartColors';

const MISSING = 'Montant à saisir';

function StayLine({ stay, onOpen }) {
  const name = [
    `Ouvrir la fiche de ${stay.clientName}`,
    stay.platform && formatPlatformLabel(stay.platform),
    stay.datesLabel, stay.nightsLabel, stay.bookedLabel,
    stay.amountMissing ? MISSING : formatCurrencyRounded(stay.amount),
  ].filter(Boolean).join(', ');
  return (
    <Box component="li" sx={{ borderTop: 1, borderColor: 'divider' }}>
      <Box
        component="button"
        type="button"
        aria-label={name}
        onClick={() => onOpen(stay.id)}
        sx={{
          display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: '2px 12px', alignItems: 'center',
          width: '100%', minHeight: 44, px: 0.5, py: 1.25, border: 0, bgcolor: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer',
          '@media (hover: hover)': { '&:hover': { bgcolor: c.cursor } },
          '&:active': { bgcolor: c.selected },
          '&:focus-visible': { outline: `2px solid ${c.current}`, outlineOffset: -2 },
        }}
      >
        <Box component="span" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{stay.clientName}</Box>
        {stay.amountMissing
          ? <Chip component="span" size="small" color="warning" variant="outlined" label={MISSING} />
          : <Box component="span" sx={{ fontWeight: 700, whiteSpace: 'nowrap', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatCurrencyRounded(stay.amount)}</Box>}
        <Box component="span" sx={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: '4px 8px', alignItems: 'center', fontSize: 13, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
          <PlatformChip platform={stay.platform} />
          <span>{stay.datesLabel} · {stay.nightsLabel}</span>
          {stay.bookedLabel && <span>{stay.bookedLabel}</span>}
        </Box>
      </Box>
    </Box>
  );
}

function StayList({ list, onOpen }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0 12px', pb: 1 }}>
        <Typography component="h4" variant="subtitle2">{list.label}</Typography>
        {!list.emptyText && (
          <Typography variant="subtitle2" component="span" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            {list.countLabel} · {formatCurrencyRounded(list.total)}
          </Typography>
        )}
      </Box>
      {list.emptyText
        ? <Typography variant="body2" color="text.secondary" sx={{ borderTop: 1, borderColor: 'divider', py: 2, px: 0.5 }}>{list.emptyText}</Typography>
        : (
          <Box component="ul" aria-label={list.label} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {list.rows.map((stay) => <StayLine key={stay.id} stay={stay} onOpen={onOpen} />)}
          </Box>
        )}
    </Box>
  );
}

export default function PaceMonthStays({ id, stays, error, onRetry, onClose, onOpenReservation }) {
  const titleId = `${id}-title`;
  return (
    <Box id={id} role="region" aria-labelledby={titleId} sx={{ border: 1, borderColor: 'divider', borderRadius: '10px', p: { xs: 1.5, sm: 2 }, mt: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
        <Typography id={titleId} component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>{stays ? stays.title : 'Séjours'}</Typography>
        <Tooltip title="Fermer la liste">
          <IconButton aria-label="Fermer la liste" onClick={onClose} sx={{ width: 44, height: 44 }}><CloseIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Box>
      {error && <ErrorAlert message="Impossible de charger les séjours de ce mois." onRetry={onRetry} sx={{ mt: 1 }} />}
      {!error && !stays && <LoadingState py={3} />}
      {!error && stays && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 3, mt: 1 }}>
          <StayList list={stays.thisYear} onOpen={onOpenReservation} />
          <StayList list={stays.lastYear} onOpen={onOpenReservation} />
        </Box>
      )}
    </Box>
  );
}
