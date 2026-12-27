import React from 'react';
import { Box, Typography } from '@mui/material';

/**
 * The facts of a fiche card in reading mode (specs/reservations/reservation-fiche-declutter.md rules 19, 24): a muted label over its value,
 * in a grid that falls to one column on a phone. A fact without a value is left out.
 *
 * Props: facts [{ label, value }]
 */
export default function FactList({ facts }) {
  return (
    <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
      {facts.filter((fact) => fact.value).map((fact) => (
        <Box key={fact.label} sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" component="dt" sx={{ display: 'block' }}>{fact.label}</Typography>
          <Typography component="dd" sx={{ m: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>{fact.value}</Typography>
        </Box>
      ))}
    </Box>
  );
}
