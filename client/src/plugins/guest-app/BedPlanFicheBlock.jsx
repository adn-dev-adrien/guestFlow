/**
 * BedPlanFicheBlock — the bed plan the guest validated in the stay app, read-only under the linen bed counters of the reservation fiche
 * (specs/guest-app/guest-app-party-and-beds.md rule 30; slot `reservation.linenBeds`, prop `reservationId`). The lines are the server's:
 * « Chambre 1 : Lit double ×1 », the guest's message, the validation date. A plan changed in the Studio since shows a note instead of the lines;
 * a stay with no validated plan, or a failed read, shows nothing.
 */
import React, { useEffect, useState } from 'react';
import { Box, Typography } from '@mui/material';
import guestAppApi from './guestAppApi';

export default function BedPlanFicheBlock({ reservationId }) {
  const [beds, setBeds] = useState(null);
  useEffect(() => {
    let alive = true;
    setBeds(null);
    Promise.resolve(guestAppApi.getBeds(reservationId))
      .then((body) => { if (alive) setBeds(body && body.beds ? body.beds : null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [reservationId]);
  if (!beds) return null;
  const date = beds.validatedAt ? new Date(beds.validatedAt).toLocaleDateString('fr-FR') : null;
  return (
    <Box data-testid="bed-plan-fiche-block">
      <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>
        Répartition choisie par le voyageur{date ? ` (validée le ${date})` : ''}
      </Typography>
      {beds.stale ? (
        <Typography variant="body2" color="text.secondary">Les couchages du logement ont changé depuis : à répartir de nouveau.</Typography>
      ) : beds.lines.map((line) => (
        <Typography key={line.roomId} variant="body2"><strong>{line.room}</strong> : {line.text}</Typography>
      ))}
      {beds.message && <Typography variant="body2" sx={{ fontStyle: 'italic', mt: 0.5 }}>« {beds.message} »</Typography>}
    </Box>
  );
}
