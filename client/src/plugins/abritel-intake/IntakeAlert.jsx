/**
 * IntakeAlert — Dashboard line for the Abritel booking mails that need the operator
 * (specs/platforms/abritel-mail-intake.md rule 7): a mail that could not be read or applied, a booking still without a
 * fiche a day after its mail, or a sender that could not be verified. Renders nothing when there is none.
 */
import React, { useEffect, useState } from 'react';
import { Stack, Typography } from '@mui/material';
import { api, displayDate, AttentionCard, ReservationLinkLine } from '../sdk';

const STATUS_TEXT = {
  pending: 'aucune fiche sur ces dates',
  proposed: 'expéditeur non vérifié',
};

export default function IntakeAlert({ attention }) {
  const [items, setItems] = useState([]);

  useEffect(() => {
    api.getAbritelIntakeAlerts().then((r) => setItems((r && r.items) || [])).catch(() => setItems([]));
  }, []);

  if (items.length === 0) return null;

  return (
    <AttentionCard attention={attention}>
      <Stack spacing={0.5}>
        {items.map((item) => (
          <ReservationLinkLine key={item.id} reservationId={item.reservationId} disabled={!item.reservationId}>
            <Typography variant="body2">
              {item.bookingNumber ? `Réservation ${item.bookingNumber}` : 'E-mail'} du {displayDate(item.receivedAt.slice(0, 10))} —{' '}
              {item.senderLine || item.error || STATUS_TEXT[item.status]}
            </Typography>
          </ReservationLinkLine>
        ))}
      </Stack>
    </AttentionCard>
  );
}
