/**
 * SasQtyRow — a priced item with a quantity stepper (− / typed count / +), the row of a SAS « Éléments manquants » page (the stay's linen items, the session's towels and bathrobes;
 * specs/resources/outside-booking-fiche-page.md rule 39). It prints the unit price it is given and sums nothing.
 *
 * Props: label, caption (the unit price words, « 3,00 € / unité »), value (the count), onChange(count) (already clamped to 0…max), max (default 999).
 */
import React from 'react';
import { Box, Button, Stack, TextField, Typography } from '@mui/material';

export default function SasQtyRow({
  label, caption, value, onChange, max = 999,
}) {
  const qty = Number(value || 0);
  const set = (next) => onChange(Math.min(max, Math.max(0, next)));
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', py: 0.5 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{label}</Typography>
        <Typography variant="caption" color="text.secondary">{caption}</Typography>
      </Box>
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
        <Button size="small" variant="outlined" onClick={() => set(qty - 1)} disabled={qty <= 0} sx={{ minWidth: 36 }}>−</Button>
        <TextField
          value={qty}
          onChange={(e) => set(Math.floor(Number(e.target.value) || 0))}
          size="small"
          sx={{ width: 56 }}
          slotProps={{ htmlInput: { 'aria-label': `Quantité : ${label}`, style: { textAlign: 'center' } } }}
        />
        <Button size="small" variant="outlined" onClick={() => set(qty + 1)} disabled={qty >= max} sx={{ minWidth: 36 }}>+</Button>
      </Stack>
    </Stack>
  );
}
