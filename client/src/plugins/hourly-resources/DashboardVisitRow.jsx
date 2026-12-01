/**
 * DashboardVisitRow — a session outside a stay, as « Arrivées du jour » lists it among the stays' arrivals
 * (specs/resources/outside-booking-fiche-page.md rules 19-21). The Accueil renders it through the `dashboard.arrivals`
 * slot, for the items the server's plugin contribution marks `kind: 'visit'`.
 *
 * `VisitRow` is the table row (desktop), `VisitCard` the phone card; both read the server's item as it is
 * (`time`, `resourceName`, `displayName`, `party`, `cardState`, `arrivalSasDone`, `arrivalSasLock`) and compute nothing.
 * A click is the role's: the reception opens the visit's mini SAS on top of the Accueil — unless the server locks it
 * (rule 17) — and the administrator opens the visit's fiche, which comes back to `/` (rule 20).
 *
 * Props (both): item, receptionMode (boolean), onChanged () => void (the day is read again after an arrival).
 */
import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { Box, Stack, TableCell, TableRow, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { StatusBadge, sasLockTooltip, useToast, withFrom } from '../sdk';
import ResourceArrivalDialog from './ResourceArrivalDialog';

const CARD_TONES = { paid: 'success', toCollect: 'error', remaining: 'warning', absent: 'info' };

function useVisitOpening({ item, receptionMode, onChanged }) {
  const navigate = useNavigate();
  const { showSuccess } = useToast();
  const [sasOpen, setSasOpen] = useState(false);
  const locked = receptionMode && item.arrivalSasLock ? sasLockTooltip('session', item.arrivalSasLock) : '';
  const open = () => {
    if (!receptionMode) navigate(withFrom(`/passages/${item.id}`, '/'));
    else if (!locked) setSasOpen(true);
  };
  const dialog = sasOpen ? (
    <ResourceArrivalDialog
      open
      bookingId={item.id}
      onClose={() => setSasOpen(false)}
      onDone={() => { setSasOpen(false); onChanged(); showSuccess('Arrivée enregistrée.'); }}
    />
  ) : null;
  return { open, locked, dialog };
}

const arrivedSx = (t, done) => (done ? { bgcolor: alpha(t.palette.grey[500], 0.18) } : {});

function PaymentBadge({ cardState }) {
  if (!cardState) return null;
  return <StatusBadge status={CARD_TONES[cardState.state] || 'neutral'} label={cardState.label} />;
}

export function VisitRow({ item, receptionMode, onChanged }) {
  const { open, locked, dialog } = useVisitOpening({ item, receptionMode, onChanged });
  return (
    <>
      <TableRow hover title={locked || undefined} sx={(t) => ({ ...arrivedSx(t, item.arrivalSasDone), cursor: locked ? 'default' : 'pointer' })} onClick={open}>
        <TableCell padding="checkbox" align="center">—</TableCell>
        <TableCell padding="checkbox" align="center">
          {item.arrivalSasDone ? <StatusBadge status="success" label="Arrivé" /> : '—'}
        </TableCell>
        <TableCell>{item.time}</TableCell>
        <TableCell>{item.resourceName}</TableCell>
        <TableCell>{item.displayName}</TableCell>
        <TableCell>{item.party}</TableCell>
        <TableCell>—</TableCell>
        <TableCell>—</TableCell>
        {!receptionMode && <TableCell><PaymentBadge cardState={item.cardState} /></TableCell>}
        <TableCell>—</TableCell>
      </TableRow>
      {dialog}
    </>
  );
}

export function VisitCard({ item, receptionMode, onChanged }) {
  const { open, locked, dialog } = useVisitOpening({ item, receptionMode, onChanged });
  return (
    <>
      <Box
        title={locked || undefined}
        onClick={(e) => { e.stopPropagation(); open(); }}
        sx={(t) => ({ m: -1.5, p: 1.5, cursor: locked ? 'default' : 'pointer', ...arrivedSx(t, item.arrivalSasDone) })}
      >
        <Stack spacing={0.5}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 700, minWidth: 0 }}>{item.time} · {item.resourceName}</Typography>
            {item.arrivalSasDone && <StatusBadge status="success" label="Arrivé" />}
          </Stack>
          <Typography variant="body2">{item.displayName}</Typography>
          <Typography variant="caption" color="text.secondary">{item.party}</Typography>
          {!receptionMode && item.cardState && <Box><PaymentBadge cardState={item.cardState} /></Box>}
        </Stack>
      </Box>
      {dialog}
    </>
  );
}
