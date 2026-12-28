/**
 * ReservationCard — the arrival line of the planning and of « Réservations à venir »
 * (specs/planning/planning-two-views.md rules 9, 10, 15; the content rules are those of specs/planning/planning-arrival-alerts.md).
 *
 * One `PlanningLine`: the check-in time, the guest, a grey line (property · platform · party), the « Prêt » tick and the
 * arrival SAS button. What needs action stays visible on the closed line as a soft badge (rotation alert, bed linen,
 * complement, caution); beds, options, resources and the note open on a click.
 *
 * Props:
 *   reservation — the stay card as the planning sends it (`id`, `clientId`, names, `propertyName`, `platform`,
 *                 `checkInTime`, `checkInReady`, party counts, beds, `options`, `resources`, `notes`, complement and caution)
 *   onToggleReady — `(reservation) => void`. Required. Ticks « Prêt ».
 *   alertInfo — { type: 'red'|'orange'|'blue', explanation: string } | undefined. The explanation is a badge.
 *   onOpenReservation / onOpenClient — `(id) => void`. Optional: the detail links to the fiche and to the client (absent for reception).
 *   openOnClick — a click on the line opens the fiche (« Réservations à venir ») and the detail stays drawn under it; the planning folds it.
 *   onOpenSas — `(reservationId) => void`. Optional: the arrival SAS button.
 *
 * Reception locks (specs/sas/reception-sas-today-only.md): `reservation.arrivalSasLock` ('done'|'past'|'future') disables
 * the SAS button with the matching tooltip, and `checkInStatusEditable === false` disables the tick. Both fields are
 * absent from admin payloads, which reads as "no lock".
 */

import React from 'react';
import { Box, Button } from '@mui/material';
import FlightLandIcon from '@mui/icons-material/FlightLand';
import PlanningLine, { LineDetails } from './PlanningLine';
import SasLaunchButton from './SasLaunchButton';
import Slot from '../plugins/sdk/Slot';
import { formatCurrency, displayQuantity } from '../utils/formatters';
import { bedsText, stayMeta } from '../utils/stayLine';
import { statusLockTooltip } from '../constants/receptionSasLock';
import { ARRIVAL_COPY } from '../constants/planningCopy';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';

const formatQty = (item) => {
  return displayQuantity(Number(item.billedUnits ?? item.quantity ?? 0));
};

export function arrivalBadges(r, alertInfo) {
  const badges = [];
  if (alertInfo?.explanation) badges.push({ label: alertInfo.explanation, status: alertInfo.type === 'blue' ? 'info' : 'error' });
  if (r.bedLinenAlert) {
    badges.push({
      label: r.bedLinenAlert.type === 'no_linen'
        ? ARRIVAL_COPY.noLinen
        : ARRIVAL_COPY.linenShort(r.bedLinenAlert.capacity, r.bedLinenAlert.required),
      status: 'warning',
    });
  }
  // A complement deferred to the check-out is written once, on the departure line (arrival-sas-rework rule 46).
  if (Number(r.complementAmount || 0) > 0 && (r.complementPaid || !r.complementDeferredToCheckout)) {
    badges.push({ label: `${r.complementPaid ? ARRIVAL_COPY.complementCollected : ARRIVAL_COPY.complement} : ${formatCurrency(r.complementAmount)}`, status: r.complementPaid ? 'success' : 'error' });
  }
  if (Number(r.cautionAmount || 0) > 0 && !r.cautionReceived) {
    badges.push({ label: `${ARRIVAL_COPY.caution} : ${formatCurrency(r.cautionAmount)}`, status: 'warning' });
  }
  return badges;
}

export default function ReservationCard({ reservation, onToggleReady, alertInfo, onOpenReservation, onOpenSas, onOpenClient, openOnClick = false }) {
  const r = reservation;
  const done = !!r.checkInReady;
  const name = `${r.firstName || ''} ${r.lastName || ''}`.trim();
  const statusLocked = r.checkInStatusEditable === false;
  const statusLabel = statusLocked ? statusLockTooltip('arrival') : (done ? ARRIVAL_COPY.readyDone : ARRIVAL_COPY.markReady);
  const options = (r.options || []).map((o) => `${o.title} ×${formatQty(o)}`).join(', ');
  const resources = (r.resources || []).map((rr) => `${rr.name} ×${formatQty(rr)}`).join(', ');
  const opensFiche = openOnClick && Boolean(onOpenReservation);
  const hasLinks = Boolean((onOpenReservation && !opensFiche) || (onOpenClient && r.clientId));
  const detailItems = [
    [ARRIVAL_COPY.beds, bedsText(r)],
    [ARRIVAL_COPY.options, options],
    [ARRIVAL_COPY.resources, resources],
    [ARRIVAL_COPY.note, r.notes],
  ];
  const hasDetail = detailItems.some(([, value]) => value) || hasLinks;

  return (
    <PlanningLine
      data-kind="arrival"
      time={r.checkInTime || '15:00'}
      icon={<FlightLandIcon />}
      tone="success"
      title={name}
      meta={stayMeta(r)}
      done={done}
      stripe={!r.arrivalSasDoneAt ? <Slot name="planning.arrivalChip" reservationId={r.id} /> : null}
      badges={arrivalBadges(r, alertInfo)}
      ticks={[{ label: `${statusLabel} : ${name}`, checked: done, disabled: statusLocked, onChange: () => onToggleReady(r), tooltip: statusLabel }]}
      actions={onOpenSas ? <SasLaunchButton compact side="arrival" done={!!r.arrivalSasDoneAt} lock={r.arrivalSasLock || null} onOpen={() => onOpenSas(r.id)} /> : null}
      onClick={opensFiche ? () => onOpenReservation(r.id) : undefined}
      detail={hasDetail ? (
        <>
          <LineDetails items={detailItems} />
          {hasLinks && (
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 0.5 }}>
              {onOpenReservation && !opensFiche && <Button size="small" variant="outlined" color="inherit" startIcon={<ArticleOutlinedIcon />} onClick={() => onOpenReservation(r.id)}>{ARRIVAL_COPY.openFiche}</Button>}
              {onOpenClient && r.clientId && <Button size="small" variant="outlined" color="inherit" startIcon={<PersonOutlineIcon />} onClick={() => onOpenClient(r.clientId)}>{ARRIVAL_COPY.openClient}</Button>}
            </Box>
          )}
        </>
      ) : null}
    />
  );
}
