// One timed card of the hourly resources on the planning (specs/plugins/plugins-phase-3c-hourly-resources.md
// rule 14): the ignition of a resource, a session of a stay, or a booking made outside a stay.
import React, { useState } from 'react';
import { prepareText } from './equipmentWords';
import {
  Box, Card, CardContent, Chip, IconButton, Tooltip, Typography,
} from '@mui/material';
import { useLocation, useNavigate } from 'react-router';
import ChecklistIcon from '@mui/icons-material/Checklist';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import HomeWorkIcon from '@mui/icons-material/HomeWork';
import PersonIcon from '@mui/icons-material/Person';
import EuroIcon from '@mui/icons-material/Euro';
import {
  api, OptionDayCard, useToast, formatCurrency, StatusBadge, withFrom, sasLockTooltip, Slot,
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

// The planning's check-in card is the model (components/ReservationCard.jsx): a badge and a time pill on the first
// row, then the logement, the client, what is to collect, the note. The same sizes, the same order, for what this
// card knows.
const softChip = (status) => (t) => ({
  bgcolor: t.palette[status].soft,
  color: t.palette[status].text,
  '& .MuiChip-icon': { color: 'inherit' },
});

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
  // Rules 4, 5 — the whole card opens the fiche, which closes back here.
  const open = () => navigate(withFrom(`/passages/${booking.id}`, `${location.pathname}${location.search}`));
  const turnover = Number(booking.turnoverMinutes || 0);
  const { cardState } = booking;
  const tone = cardState && cardState.state === 'paid' ? 'success' : 'info';
  const sasLock = booking.arrivalSasLock || null;
  const departing = Boolean(booking.arrivalSasDone);
  const departureLock = booking.departureSasLock || null;
  const sasLabel = departing ? departureLabelOf(booking) : sasLabelOf(booking);
  const stop = (e) => e.stopPropagation();
  return (
    <>
    <Card
      variant="outlined"
      {...(openable ? {
        role: 'button',
        tabIndex: 0,
        'aria-label': `Ouvrir la réservation ${booking.resourceName || 'Ressource'} ${booking.startTime}–${booking.endTime}`,
        onClick: open,
        onKeyDown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } },
      } : {})}
      sx={{
        mb: 1.5,
        borderRadius: 2,
        borderColor: 'divider',
        ...(openable && { cursor: 'pointer', '&:hover': { borderColor: 'primary.main' }, '&:focus-visible': { outline: 2, outlineColor: 'primary.main' } }),
      }}
    >
      <CardContent sx={{ p: { xs: 1.5, sm: 2 }, '&:last-child': { pb: { xs: 1.5, sm: 2 } } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, flexWrap: 'wrap' }}>
          <Chip
            icon={<Inventory2Icon sx={{ fontSize: 18 }} />}
            label={(booking.resourceName || 'Ressource').toUpperCase()}
            size="small"
            sx={[softChip(tone), { height: 26, fontSize: 12, fontWeight: 800, px: 0.5, '& .MuiChip-icon': { ml: 1, mr: -0.25 } }]}
          />
          <Chip
            icon={<AccessTimeIcon sx={{ fontSize: 16 }} />}
            label={`${booking.startTime}–${booking.endTime}`}
            size="small"
            sx={[softChip(tone), { height: 22, fontSize: 13, fontWeight: 800, borderRadius: 1.5, '& .MuiChip-icon': { ml: 0.5, mr: -0.25 } }]}
          />
          {/* specs/guest-app/guest-app-arrival-signal.md rule 15 — « Arrivé 18 h 42 » while the guest has said they are here and the arrival is not marked. */}
          {booking.external && !booking.arrivalSasDone && <Slot name="planning.arrivalChip" bookingId={booking.id} />}
          <Box sx={{ flexGrow: 1 }} />
          {booking.external && (
            <Tooltip title={sasLabel}>
              <span>
                <IconButton
                  color={(departing ? booking.departureSasDone : booking.arrivalSasDone) ? 'success' : 'primary'}
                  aria-label={sasLabel}
                  aria-disabled={(departing ? departureLock : sasLock) ? 'true' : undefined}
                  onClick={(e) => {
                    stop(e);
                    if (departing) { if (!departureLock) setDepartureOpen(true); } else if (!sasLock) setArrivalOpen(true);
                  }}
                  onKeyDown={stop}
                  sx={{ p: 1, ...((departing ? departureLock : sasLock) ? { color: 'action.disabled' } : {}) }}
                >
                  {departing
                    ? (booking.departureSasDone ? <CheckCircleIcon sx={{ fontSize: 40 }} /> : <ExitToAppIcon sx={{ fontSize: 40 }} />)
                    : (booking.arrivalSasDone ? <CheckCircleIcon sx={{ fontSize: 40 }} /> : <ChecklistIcon sx={{ fontSize: 40 }} />)}
                </IconButton>
              </span>
            </Tooltip>
          )}
        </Box>
        {/* The detail block is indented like the check-in card's, which leaves the checkbox's width at the left. */}
        <Box sx={{ pl: '40px' }}>
          {booking.propertyName && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5, minWidth: 0, maxWidth: '100%' }}>
              <HomeWorkIcon sx={{ fontSize: 18, color: 'primary.main', flexShrink: 0 }} />
              <Typography variant="subtitle1" sx={{ fontWeight: 700, color: 'primary.main', lineHeight: 1.2, minWidth: 0 }}>
                {booking.propertyName}
              </Typography>
            </Box>
          )}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.5 }}>
            <PersonIcon sx={{ fontSize: 16, color: 'text.secondary', flexShrink: 0 }} />
            <Typography variant="body1" sx={{ fontWeight: 600 }}>{booking.displayName}</Typography>
          </Box>
          {(booking.badges || []).length > 0 && (
            <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mb: 0.5 }}>
              {booking.badges.map((badge) => <StatusBadge key={badge.label} status="info" label={badge.label} />)}
            </Box>
          )}
          {prepareText(booking.equipment) && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5, overflowWrap: 'anywhere' }}>{prepareText(booking.equipment)}</Typography>
          )}
          {(booking.options || []).length > 0 && (
            <Box component="ul" aria-label="À préparer" sx={{ m: 0, mb: 0.5, p: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', columnGap: 1.5, rowGap: 0.25 }}>
              {booking.options.map((option, index) => (
                <Typography key={`${option.label}-${index}`} component="li" variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {option.quantity > 1 ? `${option.quantity} × ` : ''}{option.label}
                </Typography>
              ))}
            </Box>
          )}
          {booking.departureDue && (
            <Box sx={{ mt: 1 }}><StatusBadge status="warning" label="Séance terminée — départ à faire" /></Box>
          )}
          {booking.departureSasDone && (
            <Box sx={{ mt: 1 }}><StatusBadge status="neutral" label="Parti" /></Box>
          )}
          {cardState && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 1, flexWrap: 'wrap' }}>
              <EuroIcon sx={{ fontSize: 16, color: `${CARD_TONES[cardState.state]}.main`, flexShrink: 0 }} />
              <Chip
                label={`${cardState.label}${showsTotal(cardState.state) && Number(booking.totalPrice) > 0 ? ` : ${formatCurrency(booking.totalPrice)}` : ''}`}
                size="small"
                sx={[softChip(CARD_TONES[cardState.state]), { height: 22, fontSize: 12, fontWeight: 700 }]}
              />
            </Box>
          )}
          {turnover > 0 && (
            <Typography variant="caption" sx={{ color: 'error.main', fontWeight: 700, mt: 1, display: 'block' }}>
              Remise en état : +{turnover} min (jusqu'à {toTime(toMinutes(booking.endTime) + turnover)})
            </Typography>
          )}
        </Box>
      </CardContent>
    </Card>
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
