/**
 * SummaryItem — a `label : value` row used inside status/info cards.
 *
 * Props:
 *   label:             string                  (required)
 *   value:             ReactNode | string      (rendered when truthy/non-empty)
 *   valuePlaceholder?: string                  (rendered when value is empty; default '—')
 *
 * Layout: inline from 400 px of the row's own width (label beside value), stacked under it — the card's width decides, not the window's
 * (a card squeezed beside a list at 900 px stacks like a phone).
 */
import React from 'react';
import { Box, Typography } from '@mui/material';

function isEmptyValue(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string' && v.trim() === '') return true;
  return false;
}

export default function SummaryItem({ label, value, valuePlaceholder = '—' }) {
  const empty = isEmptyValue(value);
  return (
    <Box sx={{ containerType: 'inline-size' }}>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 0.25,
          py: 0.5,
          alignItems: 'flex-start',
          '@container (min-width: 400px)': { flexDirection: 'row', gap: 1.5, alignItems: 'baseline' },
        }}
      >
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ fontWeight: 500, '@container (min-width: 400px)': { minWidth: 160 } }}
        >
          {label}
        </Typography>
        <Typography
          variant="body2"
          sx={{
            color: empty ? 'text.disabled' : 'text.primary',
            fontStyle: empty ? 'italic' : 'normal',
            wordBreak: 'break-word',
          }}
        >
          {empty ? valuePlaceholder : value}
        </Typography>
      </Box>
    </Box>
  );
}
