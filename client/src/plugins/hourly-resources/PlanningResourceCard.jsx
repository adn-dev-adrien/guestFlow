// One timed card of the hourly resources on the planning (specs/plugins/plugins-phase-3c-hourly-resources.md
// rule 14): the ignition of a resource, a session of a stay, or a booking made outside a stay.
import React, { useState } from 'react';
import { prepareText } from './equipmentWords';
import { Box, Button, IconButton, Tooltip } from '@mui/material';
import { useLocation, useNavigate } from 'react-router';
import ChecklistIcon from '@mui/icons-material/Checklist';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import {
  api, ARRIVAL_COPY, OptionDayCard, PlanningLine, LineDetails, useToast, formatCurrency, withFrom, sasLockTooltip, Slot,
} from '../sdk';
import ResourceArrivalDialog from './ResourceArrivalDialog';
import ResourceDepartureDialog from './ResourceDepartureDialog';

// « pour demain 09:00 » / « 22:00 → pour demain 06:00 » — the « démarrer » card says what it prepares
// (specs/resources/resource-ignition-task.md §3 rule 5). A night-time ignition carries no hour of its own: the
// card sits at the end of the evening, which IS the instruction.
function ignitionLabel(item) {
  const when = Number(item.dayOffset) === 1 ? 'demain' : `dans ${Number(item.dayOffset) || 2} jours`;
  const target = `pour ${when} ${item.sessionStart}`;
  return item.time ? `${item.time} → ${target}` : target;
}

const toMinutes = (time) => {
  const [h, m] = String(time || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const toTime = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// specs/sas/outside-booking-sas.md rule 22 — the chip reads the server's `cardState` (« À encaisser », « Reste 13,00 € », « Payé », « Absent »).
const CARD_TONES = { paid: 'success', toCollect: 'error', remaining: 'warning', absent: 'info' };
const showsTotal = (state) => state === 'paid' || state === 'toCollect';

// specs/resources/outside-booking-fiche-page.md rule 11 — the stay card's SAS launcher (components/ReservationCard.jsx), for a session: a large
// icon on every outside booking, « Revoir l'accueil » once arrived, greyed with the reason when the server locks it for the reception (rules 15-17).
function sasLabelOf(booking) {
  if (booking.arrivalSasLock) return sasLockTooltip('session', booking.arrivalSasLock);
  return booking.arrivalSasDone ? 'Revoir l’accueil' : 'Accueil';
}

// Rule 40 — once arrived, the card's launcher is the departure SAS's: « Départ », the green « Revoir le départ » once departed, the lock's reason for the reception.
function departureLabelOf(booking) {
  if (booking.departureSasLock) return sasLockTooltip('sessionDeparture', booking.departureSasLock);
  return booking.departureSasDone ? 'Revoir le départ' : 'Départ';
}

function BookingCard({ booking, openable, reload }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { showSuccess } = useToast();
  const [arrivalOpen, setArrivalOpen] = useState(false);
  const [departureOpen, setDepartureOpen] = useState(false);
  // Rules 4, 5 — the line opens the fiche, which closes back here.
  const open = () => navigate(withFrom(`/passages/${booking.id}`, `${location.pathname}${location.search}`));
  const turnover = Number(booking.turnoverMinutes || 0);
  const { cardState } = booking;
  const sasLock = booking.arrivalSasLock || null;
  const departing = Boolean(booking.arrivalSasDone);
  const departureLock = booking.departureSasLock || null;
  const sasLabel = departing ? departureLabelOf(booking) : sasLabelOf(booking);
  const lock = departing ? departureLock : sasLock;
  const sasDone = departing ? booking.departureSasDone : booking.arrivalSasDone;
  const equipment = prepareText(booking.equipment);
  const options = (booking.options || []).map((option) => `${option.quantity > 1 ? `${option.quantity} × ` : ''}${option.label}`).join(', ');
  const badges = [
    ...(booking.badges || []).map((badge) => ({ label: badge.label, status: 'info' })),
    ...(booking.departureDue ? [{ label: 'Séance terminée — départ à faire', status: 'warning' }] : []),
    ...(booking.departureSasDone ? [{ label: 'Parti', status: 'neutral' }] : []),
    ...(cardState ? [{ label: `${cardState.label}${showsTotal(cardState.state) && Number(booking.totalPrice) > 0 ? ` : ${formatCurrency(booking.totalPrice)}` : ''}`, status: CARD_TONES[cardState.state] }] : []),
    ...(turnover > 0 ? [{ label: `Remise en état : +${turnover} min (jusqu'à ${toTime(toMinutes(booking.endTime) + turnover)})`, status: 'error' }] : []),
  ];
  const hasDetail = Boolean(equipment || options);
  return (
    <>
    <PlanningLine
      data-kind="session"
      time={`${booking.startTime}–${booking.endTime}`}
      icon={<Inventory2Icon />}
      tone={cardState && cardState.state === 'paid' ? 'success' : 'info'}
      title={booking.displayName}
      meta={[booking.resourceName || 'Ressource', booking.propertyName].filter(Boolean).join(' · ')}
      done={Boolean(booking.departureSasDone)}
      badges={badges}
      stripe={booking.external && !booking.arrivalSasDone ? <Slot name="planning.arrivalChip" bookingId={booking.id} /> : null}
      onClick={openable && !hasDetail ? open : undefined}
      actions={booking.external ? (
        <Tooltip title={sasLabel}>
          <span>
            <IconButton
              color={sasDone ? 'success' : 'primary'}
              aria-label={sasLabel}
              aria-disabled={lock ? 'true' : undefined}
              onClick={() => { if (departing) { if (!departureLock) setDepartureOpen(true); } else if (!sasLock) setArrivalOpen(true); }}
              sx={{ p: 0.75, ...(lock ? { color: 'action.disabled' } : {}) }}
            >
              {departing
                ? (booking.departureSasDone ? <CheckCircleIcon sx={{ fontSize: 32 }} /> : <ExitToAppIcon sx={{ fontSize: 32 }} />)
                : (booking.arrivalSasDone ? <CheckCircleIcon sx={{ fontSize: 32 }} /> : <ChecklistIcon sx={{ fontSize: 32 }} />)}
            </IconButton>
          </span>
        </Tooltip>
      ) : null}
      detail={hasDetail ? (
        <>
          <LineDetails items={[['À préparer', equipment], ['Options', options]]} />
          {openable && <Box sx={{ mt: 0.5, ml: -1 }}><Button size="small" color="inherit" onClick={open}>{ARRIVAL_COPY.openFiche}</Button></Box>}
        </>
      ) : null}
    />
    {departureOpen && (
      <ResourceDepartureDialog
        open
        bookingId={booking.id}
        onClose={() => setDepartureOpen(false)}
        onOpenFiche={openable ? (id) => navigate(withFrom(`/passages/${id}`, `${location.pathname}${location.search}`)) : undefined}
        onDone={() => { setDepartureOpen(false); reload(); showSuccess('Départ enregistré.'); }}
      />
    )}
    {arrivalOpen && (
      <ResourceArrivalDialog
        open
        bookingId={booking.id}
        onClose={() => setArrivalOpen(false)}
        onOpenFiche={openable ? (id) => navigate(withFrom(`/passages/${id}`, `${location.pathname}${location.search}`)) : undefined}
        onDone={() => { setArrivalOpen(false); reload(); showSuccess('Arrivée enregistrée.'); }}
      />
    )}
    </>
  );
}

export default function PlanningResourceCard({ entry, reload, onOpenReservation }) {
  const { showError } = useToast();
  const [done, setDone] = useState(Boolean(entry.item.done));
  const navigate = useNavigate();
  const location = useLocation();
  // The reception role has no Calendrier › Ressources: its card stays inert, like its reservation cards.
  if (entry.kind === 'booking') return <BookingCard booking={entry.item} openable={Boolean(onOpenReservation)} reload={reload} />;

  const item = entry.item;
  const isIgnition = entry.kind === 'ignition';
  // An outside booking's card carries no reservation: it opens the booking itself (nothing to open → not presented as clickable).
  const openItem = item.bookingId != null
    ? (onOpenReservation ? () => navigate(withFrom(`/passages/${item.bookingId}`, `${location.pathname}${location.search}`)) : undefined)
    : onOpenReservation;
  // Ticking « préparé » (or « démarré ») — optimistic, reverted on failure; the day's counter follows
  // once the cards are reloaded.
  const toggle = async (_, nextDone) => {
    setDone(nextDone);
    try {
      await api.setPlanningResourceCardDone(item.bookingId != null
        ? { bookingId: item.bookingId, done: nextDone, kind: item.kind }
        : {
          reservationId: item.reservationId, resourceId: item.resourceId, lineId: item.lineId ?? undefined, date: item.date, start: item.start, done: nextDone, kind: item.kind,
        });
      reload();
    } catch (e) {
      setDone(!nextDone);
      showError(e.message || 'Impossible de mettre à jour la session.');
    }
  };

  return (
    <OptionDayCard
      theme="resource"
      data={{
        items: [{
          ...item,
          // Rule 22 of specs/resources/per-person-equipment.md — what to prepare for the session (« 3 peignoirs »), said by the card's note.
          ...(prepareText(item.equipment) && !item.note ? { note: prepareText(item.equipment) } : {}),
          done,
          optionId: item.resourceId,
          title: isIgnition ? `Démarrer ${item.name}` : item.name,
          time: isIgnition ? ignitionLabel(item) : (item.end ? `${item.start}–${item.end}` : item.start),
        }],
      }}
      onItemClick={openItem}
      onToggleDone={toggle}
    />
  );
}
