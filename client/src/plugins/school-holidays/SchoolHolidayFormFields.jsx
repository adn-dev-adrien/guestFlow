import React from 'react';
import { Box, Stack, Typography, TextField, Alert } from '@mui/material';
import { ZONE_COLORS, ZONE_KEYS } from './zoneColors';
import { DateField } from '../sdk';

// The refusal of one zone, said under its field at once (specs/pricing/closures-absences-split.md rule 13); the server stays the judge.
export function zoneRefusal(form, zone) {
  const start = form[`zone${zone}_start`];
  const end = form[`zone${zone}_end`];
  if (Boolean(start) !== Boolean(end)) return 'Les deux dates, ou aucune.';
  if (start && end && end <= start) return 'La reprise suit le premier jour.';
  return '';
}

function ZoneDateFields({ zone, form, setField }) {
  const refusal = zoneRefusal(form, zone);
  const start = form[`zone${zone}_start`];
  return (
    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: '84px 1fr 1fr' }, alignItems: 'start' }}>
      <Typography
        variant="subtitle2"
        sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' }, pt: { sm: 2 }, display: 'flex', alignItems: 'center', gap: 0.75, fontWeight: 600 }}
      >
        <Box component="span" aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: ZONE_COLORS[zone] }} />
        {`Zone ${zone}`}
      </Typography>
      <DateField label="Premier jour" value={start} onChange={(e) => setField(`zone${zone}_start`, e.target.value)} fullWidth />
      <DateField
        label="Reprise des cours"
        value={form[`zone${zone}_end`]}
        onChange={(e) => setField(`zone${zone}_end`, e.target.value)}
        error={Boolean(refusal)}
        helperText={refusal || undefined}
        fullWidth
      />
    </Box>
  );
}

export default function SchoolHolidayFormFields({ form, setField, validationError }) {
  return (
    <Stack spacing={2.5} sx={{ mt: 1 }}>
      {validationError ? <Alert severity="error">{validationError}</Alert> : null}
      <TextField label="Libellé" value={form.label} onChange={(e) => setField('label', e.target.value)} fullWidth />
      {ZONE_KEYS.map((zone) => <ZoneDateFields key={zone} zone={zone} form={form} setField={setField} />)}
    </Stack>
  );
}
