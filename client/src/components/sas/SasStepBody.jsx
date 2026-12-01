/**
 * SasStepBody — the body frame of a SAS step: the big round icon centred above the page's content and the slightly larger body type scale
 * (specs/sas/arrival-departure-sas.md §6 refonte). The content sits in a focus region: an answer that removes the control holding the focus leaves it on the page (loop t22 UI22-1).
 *
 * Props: Icon (component, optional — the intro leads with its own picture), color (the mode accent, tints the round), children.
 */
import React from 'react';
import { Box, Stack } from '@mui/material';
import { alpha } from '@mui/material/styles';
import FocusKeeper from '../FocusKeeper';

export default function SasStepBody({ Icon, color, children }) {
  return (
    <Stack spacing={2} sx={{ alignItems: 'center' }}>
      {Icon && (
        <Box sx={{ width: 84, height: 84, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: alpha(color, 0.1), color, flexShrink: 0 }}>
          <Icon sx={{ fontSize: 48 }} />
        </Box>
      )}
      <FocusKeeper sx={{ width: '100%', '& .MuiTypography-body1': { fontSize: '1.1rem' }, '& .MuiTypography-body2': { fontSize: '0.95rem' } }}>{children}</FocusKeeper>
    </Stack>
  );
}
