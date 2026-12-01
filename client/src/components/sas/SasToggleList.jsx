/**
 * SasToggleList / SasToggleRow — the toggle-list step of a SAS (the « Restauration » page, specs/sas/sas-breakfast-and-catering-upsell.md; the session's « Options proposées »,
 * specs/resources/outside-booking-fiche-page.md rule 31): one row per option — title, its price words, a switch — with room under a row for what the option opens.
 *
 * SasToggleList  children — the rows, separated by dividers.
 * SasToggleRow   title, caption (the price words), checked, onChange(checked), disabled, children (what an option that is on opens under its row).
 */
import React from 'react';
import { Box, Divider, Stack, Switch, Typography } from '@mui/material';

export function SasToggleList({ children }) {
  return <Stack spacing={0.5} divider={<Divider />}>{children}</Stack>;
}

export function SasToggleRow({
  title, caption = null, checked, onChange, disabled = false, children = null,
}) {
  return (
    <Box sx={{ py: 0.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{title}</Typography>
          {caption && <Typography variant="caption" color="text.secondary">{caption}</Typography>}
        </Box>
        <Switch checked={checked} disabled={disabled} slotProps={{ input: { 'aria-label': title } }} onChange={(e) => onChange(e.target.checked)} />
      </Stack>
      {children}
    </Box>
  );
}
