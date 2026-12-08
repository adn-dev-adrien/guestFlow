/**
 * DashboardBookingTile — the bath's tile on the home's « Événements à venir » (specs/planning/dashboard-upcoming-events.md rules 9-10),
 * drawn through the `dashboard.events` slot for the events the server marks `slotKey: 'bath'`:
 * - an outside booking gives an « Arrivée » tile and a « Départ » tile — hour range, client, the SAS state and, for the administrator, the payment state;
 * - a session placed on a stay is a « Séance » tile of that stay.
 * A tap is the role's, like a stay tile's: the administrator opens the booking's fiche (`/passages/:id`, back to the home) or the stay's fiche for a session;
 * the reception opens the booking's arrival or departure SAS on top of the home — unless the server locks it (`arrivalSasLock` / `departureSasLock`) —
 * and a session stays inert for it (it has no door to the stay's fiche).
 *
 * Props (slot `dashboard.events`): event (as the server sends it), receptionMode (boolean), onChanged () => void (the day is read again after a SAS).
 */
import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { Box, Stack, Typography } from '@mui/material';
import { DayEventTile, StatusBadge, sasLockTooltip, useToast, withFrom } from '../sdk';
import ResourceArrivalDialog from './ResourceArrivalDialog';
import ResourceDepartureDialog from './ResourceDepartureDialog';

const CARD_TONES = { paid: 'success', toCollect: 'error', remaining: 'warning', absent: 'info' };

function PaymentBadge({ cardState }) {
  if (!cardState) return null;
  return <StatusBadge status={CARD_TONES[cardState.state] || 'neutral'} label={cardState.label} />;
}

// What the tile does on a tap: `open` (or null when it is inert), why it is locked, and the SAS dialog it may show.
function useBookingOpening({ event, receptionMode, onChanged }) {
  const navigate = useNavigate();
  const { showSuccess } = useToast();
  const [sasOpen, setSasOpen] = useState(false);
  const { item, kind } = event;
  const departure = kind === 'departure';
  const lock = receptionMode ? (departure ? item.departureSasLock : item.arrivalSasLock) : null;
  // A departure SAS opens once the visit has arrived, as on the Planning card.
  const notYet = receptionMode && departure && !item.arrivalSasDone;
  const locked = lock ? sasLockTooltip(departure ? 'sessionDeparture' : 'session', lock) : '';
  let open = null;
  if (!receptionMode) open = () => navigate(withFrom(`/passages/${item.id}`, '/'));
  else if (!locked && !notYet) open = () => setSasOpen(true);
  const Dialog = departure ? ResourceDepartureDialog : ResourceArrivalDialog;
  const dialog = sasOpen ? (
    <Dialog
      open
      bookingId={item.id}
      onClose={() => setSasOpen(false)}
      onDone={() => { setSasOpen(false); onChanged(); showSuccess(departure ? 'Départ enregistré.' : 'Arrivée enregistrée.'); }}
    />
  ) : null;
  return { open, locked, dialog };
}

function BookingTile({ event, receptionMode, onChanged }) {
  const { open, locked, dialog } = useBookingOpening({ event, receptionMode, onChanged });
  const { item } = event;
  return (
    <>
      <DayEventTile kind={event.kind} place={event.place} time={event.time} done={event.done} onClick={open || undefined} title={locked}>
        <Stack spacing={0.5}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant="body1" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{item.displayName}</Typography>
            {!receptionMode && <PaymentBadge cardState={item.cardState} />}
          </Stack>
          <Typography variant="body2" color="text.secondary">{`${item.startTime}–${item.endTime} · ${item.party}`}</Typography>
          {event.done && <Box><StatusBadge status="success" label={event.kind === 'departure' ? 'Parti' : 'Arrivé'} /></Box>}
        </Stack>
      </DayEventTile>
      {dialog}
    </>
  );
}

function SessionTile({ event, receptionMode }) {
  const navigate = useNavigate();
  const { item } = event;
  const open = receptionMode ? undefined : () => navigate(withFrom(`/reservations/${item.reservationId}`, '/'));
  return (
    <DayEventTile kind="session" place={event.place} time={event.time} done={event.done} onClick={open}>
      <Stack spacing={0.5}>
        <Typography variant="body1" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{item.displayName}</Typography>
        <Typography variant="body2" color="text.secondary">{`${item.resourceName} · ${item.start}–${item.end}`}</Typography>
        {event.done && <Box><StatusBadge status="success" label="Fait" /></Box>}
      </Stack>
    </DayEventTile>
  );
}

export default function DashboardBookingTile(props) {
  return props.event.kind === 'session' ? <SessionTile {...props} /> : <BookingTile {...props} />;
}
