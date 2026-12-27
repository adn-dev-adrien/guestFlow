/**
 * EffectLines — « Effet »: what a dialog's entry will do once saved, one line per consequence, as the server words them
 * (specs/pricing/closures-absences-split.md rule 12). Renders nothing without a line.
 *
 * Props:
 *   lines: string[]
 */
import React from 'react';
import { Box, Typography } from '@mui/material';

export default function EffectLines({ lines }) {
  if (!lines || lines.length === 0) return null;
  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: '14px', px: 1.75, py: 1.25 }}>
      <Typography variant="panelLabel" component="h3" sx={{ mb: 0.75 }}>Effet</Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.25 }}>
        {lines.map((line) => <Typography key={line} component="li" variant="body2" sx={{ my: 0.5 }}>{line}</Typography>)}
      </Box>
    </Box>
  );
}
