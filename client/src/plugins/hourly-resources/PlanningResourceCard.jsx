// One timed card of the hourly resources on the planning (specs/plugins/plugins-phase-3c-hourly-resources.md
// rule 14): the ignition of a resource, a session of a stay, or a booking made outside a stay.
import React, { useState } from 'react';
import { prepareText } from './equipmentWords';
import {
  Box, Card, CardContent, Chip, Link, Typography, Button,
} from '@mui/material';
import { useNavigate } from 'react-router';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import HomeWorkIcon from '@mui/icons-material/HomeWork';
import PersonIcon from '@mui/icons-material/Person';
import EuroIcon from '@mui/icons-material/Euro';
import { api, OptionDayCard, useToast, formatCurrency, StatusBadge } from '../sdk';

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

// Calendrier › Ressources, on this booking's week, with its editor open (amendment 2026-11-13).
const resourceBookingPath = (booking) => `/resource-planning?${new URLSearchParams({
  booking: String(booking.id), resource: String(booking.resourceId), date: booking.date,
}).toString()}`;

function BookingCard({ booking, openable }) {
  const navigate = useNavigate();
  const open = () => navigate(resourceBookingPath(booking));
  const turnover = Number(booking.turnoverMinutes || 0);
  // specs/resources/resource-booking-pricing-and-invoicing.md rule 28 — a guest with no stay arrives from his card, on his day: the server's `actions.arrive` (loop t2 UI2-7).
  const canArrive = Boolean(booking.actions && booking.actions.arrive);
  const { cardState } = booking;
  const tone = cardState && cardState.state === 'paid' ? 'success' : 'info';
  return (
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
          <Box sx={{ flexGrow: 1 }} />
          {canArrive && (
            <Button size="small" variant="outlined" onClick={(e) => { e.stopPropagation(); navigate(`/resource-planning?arrival=${booking.id}`); }} sx={{ minHeight: 44 }}>
              Arrivée
            </Button>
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
            {booking.clientPhone && <Typography variant="body2" color="text.secondary">· {booking.clientPhone}</Typography>}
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
          {openable && booking.external && (
            <Link
              component="button"
              type="button"
              variant="body2"
              onClick={(e) => { e.stopPropagation(); navigate(`/passages/${booking.id}`); }}
              sx={{ minHeight: 44, display: 'inline-flex', alignItems: 'center' }}
            >
              Ouvrir la fiche
            </Link>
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
  );
}

export default function PlanningResourceCard({ entry, reload, onOpenReservation }) {
  const { showError } = useToast();
  const [done, setDone] = useState(Boolean(entry.item.done));
  const navigate = useNavigate();
  // The reception role has no Calendrier › Ressources: its card stays inert, like its reservation cards.
  if (entry.kind === 'booking') return <BookingCard booking={entry.item} openable={Boolean(onOpenReservation)} />;

  const item = entry.item;
  const isIgnition = entry.kind === 'ignition';
  // An outside booking's card carries no reservation: it opens the booking itself (nothing to open → not presented as clickable).
  const openItem = item.bookingId != null
    ? (onOpenReservation ? () => navigate(resourceBookingPath({ id: item.bookingId, resourceId: item.resourceId, date: item.sessionDate })) : undefined)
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
