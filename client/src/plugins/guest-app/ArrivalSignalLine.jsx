/**
 * ArrivalSignalLine — « Arrivé à 16 h 42 (signalé par le client) » (specs/guest-app/guest-app-arrival-signal.md rule 15), under the arrival hour of the reservation fiche
 * (slot `reservation.arrivalLine`, prop `reservationId`) and of the « Passage » fiche of a bath (slot `outsideBooking.arrivalLine`, prop `bookingId`). The sentence is the server's;
 * a fiche whose guest has not signalled, or whose read fails, shows nothing.
 */
import React, { useEffect, useState } from 'react';
import { Box, Typography } from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlineOutlined';
import guestAppApi from './guestAppApi';

export default function ArrivalSignalLine({ reservationId = null, bookingId = null }) {
  const [line, setLine] = useState(null);
  useEffect(() => {
    let alive = true;
    setLine(null);
    const read = bookingId ? guestAppApi.getArrivalSignal('booking', bookingId) : guestAppApi.getArrivalSignal('reservation', reservationId);
    Promise.resolve(read)
      .then((body) => { if (alive) setLine(body && body.signal ? body.signal.line : null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [reservationId, bookingId]);
  if (!line) return null;
  return (
    <Box data-testid="arrival-signal-line" sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
      <CheckCircleOutlineIcon sx={{ fontSize: 18, color: 'success.main', flexShrink: 0 }} />
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{line}</Typography>
    </Box>
  );
}
