/**
 * RemainingToPlace — the « Reste à placer » line at the top of the sleeping plan (specs/reservations/composed-stay-party-per-property.md rules 4-6): how many
 * people of the group nobody sleeps with yet, in a badge whose tone says whether the plan is complete. Specific to the composition card, so it lives with it.
 *
 * Props:
 *   remaining   `summary.remaining` of the server's preview — `{ text, tone: 'success' | 'warning' | 'error' }` — or null when the group is empty.
 *               The text and the tone are the server's; nothing is counted here.
 */
import React from 'react';
import { Box } from '@mui/material';
import { StatusBadge } from '../sdk';

export default function RemainingToPlace({ remaining }) {
  if (!remaining) return null;
  return (
    <Box role="status" data-testid="remaining-to-place" sx={{ display: 'flex', mb: 1.5 }}>
      <StatusBadge status={remaining.tone} label={remaining.text} wrap />
    </Box>
  );
}
