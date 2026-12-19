/**
 * StayEventBody — a stay's departure or arrival on the home's « Événements à venir » (specs/planning/dashboard-upcoming-events.md
 * rule 9), drawn as the planning's one line (`DayEventTile` → `PlanningLine`, specs/planning/planning-two-views.md rule 15): the guest,
 * the property and the party, the ticks « Prêt » / « Arrivé » (arrival) or « Parti » (departure), the SAS button. The beds, the
 * options and resources, the note and what is left to collect (administrator only) open with the line; the caution not received
 * stays visible as a badge. Every figure and flag is the server's; the locks come as `checkInStatusEditable` / `checkOutStatusEditable`
 * (reception payload) and read as « always editable » when absent.
 *
 * Props:
 *   kind              'departure' | 'arrival'
 *   reservation       the stay card as GET /api/planning/today sends it
 *   time              string    the hour of the event
 *   done?             boolean   the event is done (quiet line)
 *   receptionMode     boolean   finance-free: no payments cell
 *   action?           ReactNode the SAS button
 *   onOpen?           () => void  opens the fiche (a line without detail); absent for reception
 *   onToggle          (reservation, field) => void   ticks `checkInReady` / `checkOutDone`
 *   onCheckInDone     (reservation) => void          ticks « Arrivé » (which also ticks « Prêt »)
 */
import React from 'react';
import { Box, Button } from '@mui/material';
import DayEventTile from './DayEventTile';
import { LineDetails } from './PlanningLine';
import CollectionStatusCell from './CollectionStatusCell';
import { formatCurrency } from '../utils/formatters';
import { bedsText, stayMeta } from '../utils/stayLine';
import { statusLockTooltip } from '../constants/receptionSasLock';
import { ARRIVAL_COPY, STAY_EVENT_COPY } from '../constants/planningCopy';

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

export default function StayEventBody({
  kind, reservation: r, time, done, receptionMode, action, onOpen, onToggle, onCheckInDone,
}) {
  const arrival = kind === 'arrival';
  const locked = (arrival ? r.checkInStatusEditable : r.checkOutStatusEditable) === false;
  const titleOf = (label) => (locked ? statusLockTooltip(arrival ? 'arrival' : 'departure') : label);
  const name = `${r.firstName || ''} ${r.lastName || ''}`.trim();
  const cautionDue = arrival && Number(r.cautionAmount || 0) > 0 && !r.cautionReceived;
  const tick = (label, caption, checked, onChange, extra = {}) => ({
    label: `${titleOf(label)} : ${name}`, caption, checked, onChange, disabled: locked, tooltip: titleOf(label), ...extra,
  });
  const ticks = arrival
    ? [
      tick(STAY_EVENT_COPY.readyTitle, STAY_EVENT_COPY.ready, !!r.checkInReady, () => onToggle(r, 'checkInReady')),
      tick(STAY_EVENT_COPY.arrivedTitle, STAY_EVENT_COPY.arrived, !!r.checkInDone, () => onCheckInDone(r)),
    ]
    : [tick(STAY_EVENT_COPY.leftTitle, STAY_EVENT_COPY.left, !!r.checkOutDone, () => onToggle(r, 'checkOutDone'))];
  const extras = optionsResourcesText(r);
  const beds = arrival ? bedsText(r) : null;
  const collection = !receptionMode ? <CollectionStatusCell collection={r.operationalCollection} side={kind} variant="card" /> : null;
  const detailItems = [[ARRIVAL_COPY.beds, beds], [STAY_EVENT_COPY.extras, extras], [ARRIVAL_COPY.note, r.notes]];
  const hasDetail = detailItems.some(([, value]) => value) || Boolean(collection) || Boolean(onOpen);
  return (
    <DayEventTile
      kind={kind}
      name={name}
      meta={stayMeta(r, { party: arrival })}
      time={time}
      done={done}
      badges={cautionDue ? [{ label: `${ARRIVAL_COPY.caution} : ${formatCurrency(r.cautionAmount)}`, status: 'warning' }] : []}
      ticks={ticks}
      action={action}
      detail={hasDetail ? (
        <>
          <LineDetails items={detailItems} />
          {collection && <Box sx={{ mt: 0.5 }}>{collection}</Box>}
          {onOpen && <Box sx={{ mt: 0.5, ml: -1 }}><Button size="small" color="inherit" onClick={onOpen}>{ARRIVAL_COPY.openFiche}</Button></Box>}
        </>
      ) : null}
    />
  );
}
