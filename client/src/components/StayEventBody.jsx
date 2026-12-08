/**
 * StayEventBody — the body of a stay's departure or arrival tile on the home (specs/planning/dashboard-upcoming-events.md rule 9): the client,
 * the beds to prepare, the options and resources, the note, what is left to collect (administrator only) and the caution, with the
 * ticks « Prêt » / « Arrivé » (arrival) or « Parti » (departure). From `md` it lays out in a row of columns, below it the client and the ticks share the first line and the rest stacks under them.
 * Every figure and flag is the server's; the locks come as `checkInStatusEditable` / `checkOutStatusEditable` (reception payload) and read as « always editable » when absent.
 *
 * Props:
 *   kind              'departure' | 'arrival'
 *   reservation       the stay card as GET /api/planning/today sends it
 *   receptionMode     boolean   finance-free: no payments cell
 *   onToggle          (reservation, field) => void   ticks `checkInReady` / `checkOutDone`
 *   onCheckInDone     (reservation) => void          ticks « Arrivé » (which also ticks « Prêt »)
 */
import React from 'react';
import { Box, Checkbox, Stack, Tooltip, Typography } from '@mui/material';
import CollectionStatusCell from './CollectionStatusCell';
import { formatCurrency } from '../utils/formatters';
import { statusLockTooltip } from '../constants/receptionSasLock';

const optionsResourcesText = (r) => {
  const optionsText = (r.options || []).map((o) => `${o.title} x${o.displayCount ?? o.quantity}`).join(', ');
  const resourcesText = [
    ...(Number(r.babyBeds || 0) > 0 ? [`Lit bébé ×${r.babyBeds}`] : []),
    ...(r.resources || []).map((rr) => `${rr.name} x${rr.quantity}`),
  ].join(', ');
  return [optionsText, resourcesText].filter(Boolean).join(' | ') || null;
};

// « D:1 / S:2 / B:0 », or null when the stay has no bed at all: the server zeroes the bed counts of a
// stay without a bed-linen option (specs/linen/bed-config-in-linen-card.md rules 7, 14), so « D:0 / S:0 / B:0 »
// would only say « nothing to prepare » in a misleading way.
export const bedsLabel = (r) => {
  const [d, s, b] = [r.doubleBeds, r.singleBeds, r.babyBeds].map((n) => Number(n || 0));
  return d || s || b ? `D:${d} / S:${s} / B:${b}` : null;
};

function Tick({ label, title, checked, onChange, disabled, sx }) {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
      <Tooltip title={title}>
        <span>
          <Checkbox checked={checked} onChange={onChange} sx={{ p: 1.25, ...sx }} disabled={disabled} slotProps={{ input: { 'aria-label': title } }} />
        </span>
      </Tooltip>
      <Typography variant="body2" sx={{ ml: -0.5, mr: 1 }}>{label}</Typography>
    </Box>
  );
}

const READY_SX = { color: 'success.main', '&.Mui-checked': { color: 'success.main' } };

export default function StayEventBody({
  kind, reservation: r, receptionMode, onToggle, onCheckInDone,
}) {
  const arrival = kind === 'arrival';
  const locked = (arrival ? r.checkInStatusEditable : r.checkOutStatusEditable) === false;
  const titleOf = (label) => (locked ? statusLockTooltip(arrival ? 'arrival' : 'departure') : label);
  const cautionOk = Number(r.cautionAmount || 0) <= 0 || !!r.cautionReceived;
  const extras = optionsResourcesText(r);
  const beds = arrival ? bedsLabel(r) : null;
  return (
    <Box
      sx={{
        display: 'grid',
        gap: { xs: 1, md: 2 },
        gridTemplateColumns: { xs: 'minmax(0, 1fr) auto', md: `minmax(0, 1fr) minmax(0, 1.4fr)${receptionMode ? '' : ' minmax(0, 1fr)'} auto` },
        alignItems: { xs: 'center', md: 'start' },
      }}
    >
      <Box sx={{ order: { xs: 0, md: 0 }, minWidth: 0 }}>
        <Typography variant="body1" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{r.firstName} {r.lastName}</Typography>
        {beds && <Typography variant="caption" color="text.secondary" component="div">{`Lits : ${beds}`}</Typography>}
      </Box>
      <Stack spacing={0.25} sx={{ order: { xs: 2, md: 1 }, gridColumn: { xs: '1 / -1', md: 'auto' }, minWidth: 0 }}>
        {extras && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{extras}</Typography>}
        {r.notes && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>Note : {r.notes}</Typography>}
      </Stack>
      {!receptionMode && (
        <Stack spacing={0.5} sx={{ order: { xs: 3, md: 2 }, gridColumn: { xs: '1 / -1', md: 'auto' }, minWidth: 0 }}>
          <CollectionStatusCell collection={r.operationalCollection} side={kind} variant="card" />
          {arrival && Number(r.cautionAmount || 0) > 0 && (
            <Typography variant="caption" sx={{ color: cautionOk ? 'success.main' : 'error.main', fontWeight: 700 }}>
              Caution {cautionOk ? 'OK' : 'NON'} ({formatCurrency(r.cautionAmount)})
            </Typography>
          )}
        </Stack>
      )}
      {receptionMode && arrival && Number(r.cautionAmount || 0) > 0 && (
        <Typography variant="caption" sx={{ color: cautionOk ? 'success.main' : 'error.main', fontWeight: 700, order: { xs: 3, md: 2 }, gridColumn: { xs: '1 / -1', md: 'auto' } }}>
          Caution {cautionOk ? 'OK' : 'NON'} ({formatCurrency(r.cautionAmount)})
        </Typography>
      )}
      <Box sx={{ order: { xs: 1, md: 3 }, display: 'flex', flexWrap: 'nowrap', justifyContent: 'flex-end', mr: { xs: -1, md: 0 } }}>
        {arrival ? (
          <>
            <Tick label="Prêt" title={titleOf('Logement prêt')} checked={!!r.checkInReady} onChange={() => onToggle(r, 'checkInReady')} disabled={locked} sx={READY_SX} />
            <Tick label="Arrivé" title={titleOf('Locataires arrivés')} checked={!!r.checkInDone} onChange={() => onCheckInDone(r)} disabled={locked} />
          </>
        ) : (
          <Tick label="Parti" title={titleOf('Départ effectué')} checked={!!r.checkOutDone} onChange={() => onToggle(r, 'checkOutDone')} disabled={locked} />
        )}
      </Box>
    </Box>
  );
}
