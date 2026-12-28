/**
 * StaysInProgressList — the home's « Séjours en cours » (specs/planning/dashboard-day-strip-and-key-figures.md rule 14): the stays
 * begun before today and leaving after it, drawn as the tiles of « Événements à venir » (`DayEventTile`), in the order the server
 * sent. A tile opens the stay's fiche. No stay → nothing drawn.
 *
 * Props:
 *   stays    [{ key, untilLabel, reservation }]   GET /api/planning/today → `inProgress`
 *   onOpen?  (reservation) => void                 opens the fiche; absent for reception
 */
import React from 'react';
import { Box, Stack, Typography } from '@mui/material';
import DayEventTile from './DayEventTile';
import { stayMeta } from '../utils/stayLine';
import { STAYS_IN_PROGRESS_TITLE } from '../constants/planningCopy';

export default function StaysInProgressList({ stays, onOpen }) {
  if (!stays || stays.length === 0) return null;
  return (
    <Box component="section" aria-label={STAYS_IN_PROGRESS_TITLE} data-testid="stays-in-progress">
      <Typography variant="sectionHeader" gutterBottom>{STAYS_IN_PROGRESS_TITLE}</Typography>
      <Stack spacing={1.25}>
        {stays.map(({ key, untilLabel, reservation: r }) => (
          <DayEventTile
            key={key}
            kind="stay"
            name={`${r.firstName || ''} ${r.lastName || ''}`.trim()}
            meta={[stayMeta(r), untilLabel].filter(Boolean).join(' · ')}
            onClick={onOpen ? () => onOpen(r) : undefined}
          />
        ))}
      </Stack>
    </Box>
  );
}
