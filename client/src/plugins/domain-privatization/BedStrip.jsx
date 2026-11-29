/**
 * BedStrip — the beds of a sleeping tile, drawn (specs/reservations/domain-privatization.md rule 27): one small rounded rectangle per bed, filled when
 * someone sleeps in it, rounder and smaller for baby beds. Purely presentational: the counts are the server's (`tiles` of the quote answer), the
 * words that say the same thing sit beside it, so the drawing is hidden from assistive technology.
 *
 * Props:
 *   beds         number of beds
 *   taken        beds taken (the first ones are drawn filled)
 *   babyBeds?    number of baby beds
 *   babiesTaken? baby beds taken
 *   tone?        'primary' (default, a property) | 'secondary' (an extra bed: honey)
 */
import React from 'react';
import { Box } from '@mui/material';

const bedSx = (tone, filled, baby) => (t) => ({
  display: 'inline-block',
  width: baby ? 14 : 22,
  height: 16,
  borderRadius: baby ? '7px' : '4px',
  border: `1.5px solid ${t.palette[tone].main}`,
  bgcolor: filled ? t.palette[tone].main : 'transparent',
});

export default function BedStrip({
  beds, taken, babyBeds = 0, babiesTaken = 0, tone = 'primary',
}) {
  return (
    <Box aria-hidden="true" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
      {Array.from({ length: beds }, (_, i) => <Box key={`bed-${i}`} component="span" sx={bedSx(tone, i < taken, false)} />)}
      {Array.from({ length: babyBeds }, (_, i) => <Box key={`baby-${i}`} component="span" sx={bedSx(tone, i < babiesTaken, true)} />)}
    </Box>
  );
}
