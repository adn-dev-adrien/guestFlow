/**
 * DashboardBookingTile — the bath's tile on the home's « Événements à venir » (specs/planning/dashboard-upcoming-events.md rules 9-10, amended by
 * specs/planning/dashboard-events-fiche-and-sas.md rules 3-9), drawn through the `dashboard.events` slot for the events the server marks `slotKey: 'bath'`:
 * - an outside booking gives an « Arrivée » tile and, once it has arrived, a « Départ » tile — one compact body like a stay tile's (client · hour range and party ·
 *   payment state for the administrator, then the SAS button, which is the server's `event.sas`: done, reception lock);
 * - a session placed on a stay is a « Séance » tile of that stay, with no button.
 * Touching the tile opens the booking's fiche (`/passages/:id`, back to the home) for the administrator, or the stay's fiche for a session; for the reception the tile is
 * inert — its only door is the SAS button, which opens the arrival or departure SAS on top of the home.
 *
 * Props (slot `dashboard.events`): event (as the server sends it), receptionMode (boolean), onChanged () => void (the day is read again after a SAS).
 */
import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { Box, Typography } from '@mui/material';
import { DayEventTile, SasLaunchButton, StatusBadge, useToast, withFrom } from '../sdk';
import ResourceArrivalDialog from './ResourceArrivalDialog';
import ResourceDepartureDialog from './ResourceDepartureDialog';

const CARD_TONES = { paid: 'success', toCollect: 'error', remaining: 'warning', absent: 'info' };

function PaymentBadge({ cardState }) {
  if (!cardState) return null;
  return <StatusBadge status={CARD_TONES[cardState.state] || 'neutral'} label={cardState.label} />;
}

// The SAS dialog a tile's button opens, and the tap of the tile itself.
function useBookingOpening({ event, receptionMode, onChanged }) {
  const navigate = useNavigate();
  const { showSuccess } = useToast();
  const [sasOpen, setSasOpen] = useState(false);
  const { item, kind } = event;
  const departure = kind === 'departure';
  const open = receptionMode ? undefined : () => navigate(withFrom(`/passages/${item.id}`, '/'));
  const Dialog = departure ? ResourceDepartureDialog : ResourceArrivalDialog;
  const dialog = sasOpen ? (
    <Dialog
      open
      bookingId={item.id}
      onClose={() => setSasOpen(false)}
      onDone={() => { setSasOpen(false); onChanged(); showSuccess(departure ? 'Départ enregistré.' : 'Arrivée enregistrée.'); }}
    />
  ) : null;
  const button = event.sas ? (
    <SasLaunchButton
      compact
      side={event.sas.side}
      done={event.sas.done}
      lock={event.sas.lock}
      lockMode={departure ? 'sessionDeparture' : 'session'}
      onOpen={() => setSasOpen(true)}
    />
  ) : null;
  return { open, button, dialog };
}

function BookingTile({ event, receptionMode, onChanged }) {
  const { open, button, dialog } = useBookingOpening({ event, receptionMode, onChanged });
  const { item } = event;
  const detail = [`${item.startTime}–${item.endTime}`, item.party].filter(Boolean).join(' · ');
  return (
    <>
      <DayEventTile kind={event.kind} place={event.place} time={event.time} done={event.done} onClick={open} action={button}>
        <Box sx={{ display: 'grid', gap: { xs: 0.5, md: 2 }, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: `minmax(0, 1fr) minmax(0, 1.4fr)${receptionMode ? '' : ' auto'}` }, alignItems: 'center' }}>
          <Typography variant="body1" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{item.displayName}</Typography>
          <Box sx={{ display: { xs: 'flex', md: 'contents' }, alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant="body2" color="text.secondary">{detail}</Typography>
            {!receptionMode && item.cardState && <Box><PaymentBadge cardState={item.cardState} /></Box>}
          </Box>
        </Box>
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
      <Box sx={{ display: 'grid', gap: { xs: 0.5, md: 2 }, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) minmax(0, 1.4fr)' }, alignItems: 'center' }}>
        <Typography variant="body1" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{item.displayName}</Typography>
        <Typography variant="body2" color="text.secondary">{`${item.resourceName} · ${item.start}–${item.end}`}</Typography>
      </Box>
    </DayEventTile>
  );
}

export default function DashboardBookingTile(props) {
  return props.event.kind === 'session' ? <SessionTile {...props} /> : <BookingTile {...props} />;
}
