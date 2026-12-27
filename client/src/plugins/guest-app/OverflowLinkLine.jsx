/**
 * OverflowLinkLine — « Fiche liée — Annexe Granja » on the main stay and « Séjour principal » on the stay of the overflow lodging
 * (specs/guest-app/guest-app-party-and-beds.md rule 38; slot `reservation.arrivalLine`, prop `reservationId`). The link and the lodging's name are the server's; a stay with no
 * link, or a failed read, shows nothing.
 */
import React, { useEffect, useState } from 'react';
import { Box, Link, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import LinkIcon from '@mui/icons-material/LinkOutlined';
import guestAppApi from './guestAppApi';

export default function OverflowLinkLine({ reservationId }) {
  const [link, setLink] = useState(null);
  useEffect(() => {
    let alive = true;
    setLink(null);
    Promise.resolve(guestAppApi.getOverflowLink(reservationId))
      .then((body) => { if (alive) setLink(body && body.link ? body.link : null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [reservationId]);
  if (!link) return null;
  return (
    <Box data-testid="overflow-link-line" sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
      <LinkIcon sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{link.kind === 'overflow' ? 'Fiche liée' : 'Séjour principal'} :</Typography>
      <Link component={RouterLink} to={`/reservations/${link.reservationId}`} variant="body2">{link.kind === 'overflow' ? link.name : `${link.name}${link.reservationNumber ? ` · n° ${link.reservationNumber}` : ''}`}</Link>
    </Box>
  );
}
