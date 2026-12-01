/**
 * SasIntroDateRow — the arrival / departure line of a SAS intro, in the planning cards' visual language: a coloured ARRIVÉE / DÉPART chip (FlightLand / FlightTakeoff), the long date
 * and a time pill, left-aligned. Used by the stay's SAS and the session's SAS (specs/resources/outside-booking-fiche-page.md rule 39).
 *
 * Props: kind ('arrival' | 'departure'), date (YYYY-MM-DD), time (the pill's text).
 */
import React from 'react';
import { Chip, Stack, Typography } from '@mui/material';
import FlightLandIcon from '@mui/icons-material/FlightLand';
import FlightTakeoffIcon from '@mui/icons-material/FlightTakeoff';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import { displayDateLong } from '../../utils/formatters';

export default function SasIntroDateRow({ kind, date, time }) {
  const isArrival = kind === 'arrival';
  const bg = isArrival ? 'warning.main' : 'info.main'; // ochre arrival / slate departure (mode palette)
  const Icon = isArrival ? FlightLandIcon : FlightTakeoffIcon;
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
      <Chip
        icon={<Icon sx={{ fontSize: 16 }} />}
        label={isArrival ? 'ARRIVÉE' : 'DÉPART'}
        size="small"
        sx={{ height: 24, fontSize: 11, fontWeight: 800, color: 'common.white', bgcolor: bg, '& .MuiChip-icon': { ml: 1, mr: -0.25, color: 'common.white' } }}
      />
      <Typography variant="body1" sx={{ fontWeight: 600 }}>{displayDateLong(date)}</Typography>
      <Chip
        icon={<AccessTimeIcon sx={{ fontSize: 14 }} />}
        label={time}
        size="small"
        sx={{ height: 20, fontSize: 12, fontWeight: 800, borderRadius: 1.5, color: 'common.white', bgcolor: bg, '& .MuiChip-icon': { ml: 0.5, mr: -0.25, color: 'common.white' } }}
      />
    </Stack>
  );
}
