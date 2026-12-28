/**
 * DepartureMiniRow — the departure line of the planning (specs/planning/planning-two-views.md rules 9, 10; the cleaning
 * alert is that of specs/planning/planning-arrival-alerts.md).
 *
 * One `PlanningLine`: the check-out time, the guest, a grey line (property · platform), the « Départ validé » tick and the
 * departure SAS button. The cleaning alert (`alertInfo`) and what is left to collect (`departureDue`: red « Complément à percevoir »,
 * grey « Note ») stay visible on the closed line as soft badges; the handover note
 * written at check-in opens with the line.
 *
 * Props:
 *   reservation — { id, clientId, firstName, lastName, propertyName, platform, checkOutTime, checkOutDone,
 *                   departureHandoverNote, departureSasDoneAt, departureSasLock, checkOutStatusEditable,
 *                   departureDue: { pending, note } }
 *   onToggleDone — `(reservation) => void`. Required. Ticks the departure.
 *   alertInfo — { type, explanation?, cleaningDisplay? } | undefined. `explanation` and « Ménage : … » are badges.
 *   onOpenReservation / onOpenClient — `(id) => void`. Optional: the detail links (absent for reception).
 *   onOpenSas — `(reservationId) => void`. Optional: the departure SAS button.
 */

import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import FlightTakeoffIcon from '@mui/icons-material/FlightTakeoff';
import PlanningLine from './PlanningLine';
import SasLaunchButton from './SasLaunchButton';
import { stayMeta } from '../utils/stayLine';
import { formatCurrency } from '../utils/formatters';
import { statusLockTooltip } from '../constants/receptionSasLock';
import { ARRIVAL_COPY, DEPARTURE_COPY } from '../constants/planningCopy';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';

export function departureBadges(alertInfo, due) {
  const badges = [];
  if (alertInfo?.explanation) badges.push({ label: alertInfo.explanation, status: alertInfo.type === 'blue' ? 'info' : 'error' });
  if (alertInfo?.cleaningDisplay) badges.push({ label: `${DEPARTURE_COPY.cleaning} : ${alertInfo.cleaningDisplay}`, status: 'error' });
  if (Number(due?.pending) > 0) badges.push({ label: `${DEPARTURE_COPY.complementDue} : ${formatCurrency(due.pending)}`, status: 'error' });
  if (Number(due?.note) > 0) badges.push({ label: `${DEPARTURE_COPY.note} : ${formatCurrency(due.note)}`, status: 'neutral' });
  return badges;
}

export default function DepartureMiniRow({ reservation, onToggleDone, alertInfo, onOpenReservation, onOpenSas, onOpenClient }) {
  const r = reservation;
  const done = Boolean(r.checkOutDone);
  const name = `${r.firstName || ''} ${r.lastName || ''}`.trim();
  const statusLocked = r.checkOutStatusEditable === false;
  const statusLabel = statusLocked ? statusLockTooltip('departure') : (done ? DEPARTURE_COPY.doneLabel : DEPARTURE_COPY.markDone);
  const hasLinks = Boolean(onOpenReservation || (onOpenClient && r.clientId));
  const hasDetail = Boolean(r.departureHandoverNote) || hasLinks;
  return (
    <PlanningLine
      data-kind="departure"
      time={r.checkOutTime || '10:00'}
      icon={<FlightTakeoffIcon />}
      tone="neutral"
      title={name}
      meta={stayMeta(r, { party: false })}
      done={done}
      badges={departureBadges(alertInfo, r.departureDue)}
      ticks={[{ label: `${statusLabel} : ${name}`, checked: done, disabled: statusLocked, onChange: () => onToggleDone(r), tooltip: statusLabel }]}
      actions={onOpenSas ? <SasLaunchButton compact side="departure" done={!!r.departureSasDoneAt} lock={r.departureSasLock || null} onOpen={() => onOpenSas(r.id)} /> : null}
      detail={hasDetail ? (
        <>
          {r.departureHandoverNote && (
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              <Typography component="span" variant="body2" color="text.secondary">{DEPARTURE_COPY.handoverNote} : </Typography>
              {r.departureHandoverNote}
            </Typography>
          )}
          {hasLinks && (
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 0.5 }}>
              {onOpenReservation && <Button size="small" variant="outlined" color="inherit" startIcon={<ArticleOutlinedIcon />} onClick={() => onOpenReservation(r.id)}>{ARRIVAL_COPY.openFiche}</Button>}
              {onOpenClient && r.clientId && <Button size="small" variant="outlined" color="inherit" startIcon={<PersonOutlineIcon />} onClick={() => onOpenClient(r.clientId)}>{ARRIVAL_COPY.openClient}</Button>}
            </Box>
          )}
        </>
      ) : null}
    />
  );
}
