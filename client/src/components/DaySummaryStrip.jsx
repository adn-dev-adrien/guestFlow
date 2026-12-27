/**
 * DaySummaryStrip — the home's « Aujourd'hui » strip (specs/planning/dashboard-day-strip-and-key-figures.md rules 6-9): four static
 * tiles — arrivals, departures, stays in progress, people on site. Every label, count and caption comes from the server's
 * `daySummary`; the strip only lays them out (four in a row from `sm`, two per row on a phone). No amount: reception sees it.
 *
 * Props:
 *   summary   [{ key, label, count, caption }]   `GET /api/planning/today` → `daySummary`; empty or absent → nothing drawn
 */
import React from 'react';
import { Box } from '@mui/material';
import SelectableTile from './SelectableTile';

export default function DaySummaryStrip({ summary }) {
  if (!summary || summary.length === 0) return null;
  return (
    <Box
      component="section"
      aria-label="Aujourd'hui"
      data-testid="day-summary-strip"
      sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }, gap: { xs: 1, sm: 1.5 }, mb: 2 }}
    >
      {summary.map((item) => (
        <SelectableTile key={item.key} label={item.label} value={String(item.count)} caption={item.caption} />
      ))}
    </Box>
  );
}
