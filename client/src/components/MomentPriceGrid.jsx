/**
 * MomentPriceGrid — four prices in a 2 × 2 grid: rows « Journée » / « Soirée », columns « Semaine » / « Week-end »
 * (specs/options/option-day-evening-prices.md rule 1). Generic: it edits text, the caller owns the form and the server prices.
 *
 * Props:
 *   value      { weekDay, weekEvening, weekendDay, weekendEvening } — the text typed in each cell (a comma is fine)
 *   onChange   (cell, text) => void
 *   errors?    { [cell]: sentence } — a refusal is drawn under its cell, the whole width of its row on a phone
 *   unit?      string drawn after each price (default « € »)
 *   label?     accessible name of the group (default « Prix selon le moment »)
 *
 * From `sm` the cells sit in two columns under their captions; on a phone every cell has its own row with its caption.
 */
import React from 'react';
import { Box, TextField, Typography } from '@mui/material';

const ROWS = [
  { band: 'Journée', cells: [['weekDay', 'Semaine'], ['weekendDay', 'Week-end']] },
  { band: 'Soirée', cells: [['weekEvening', 'Semaine'], ['weekendEvening', 'Week-end']] },
];

export default function MomentPriceGrid({
  value = {}, onChange, errors = {}, unit = '€', label = 'Prix selon le moment',
}) {
  return (
    <Box role="group" aria-label={label} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'max-content 1fr 1fr' }, columnGap: 1.5, rowGap: { xs: 1, sm: 1.5 }, alignItems: 'start', maxWidth: 520 }}>
      <Box component="span" sx={{ display: { xs: 'none', sm: 'block' } }} />
      {['Semaine', 'Week-end'].map((caption) => (
        <Typography key={caption} variant="caption" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>{caption}</Typography>
      ))}
      {ROWS.map((row) => (
        <React.Fragment key={row.band}>
          <Typography variant="body2" sx={{ pt: { sm: 1 }, fontWeight: { xs: 600, sm: 400 } }}>{row.band}</Typography>
          {row.cells.map(([cell, caption]) => (
            <Box key={cell}>
              <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'block', sm: 'none' }, mb: 0.5 }}>{caption}</Typography>
              <TextField
                size="small"
                fullWidth
                value={value[cell] ?? ''}
                onChange={(e) => onChange(cell, e.target.value)}
                error={Boolean(errors[cell])}
                helperText={errors[cell] || undefined}
                required
                slotProps={{
                  htmlInput: { inputMode: 'decimal', 'aria-label': `${row.band} · ${caption}`, style: { textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: 16 } },
                  input: { endAdornment: <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap', ml: 0.5 }}>{unit}</Typography> },
                }}
              />
            </Box>
          ))}
        </React.Fragment>
      ))}
    </Box>
  );
}
