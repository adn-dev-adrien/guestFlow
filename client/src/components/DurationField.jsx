import React, { useEffect, useState } from 'react';
import { Box, FormHelperText, InputAdornment, TextField, Typography } from '@mui/material';

/**
 * DurationField — a duration typed in two numeric boxes, hours and minutes (the unit sits inside the box). The value is
 * a number of minutes; input-shape problems (not a whole number, minutes over 59, over `max`) turn the field red with
 * the reason and are never clamped. The business rules stay with the caller / the server.
 *
 * Props:
 * - label (string): caption above the boxes; also names the boxes for screen readers.
 * - value (number | null): minutes. null = empty (only with `allowEmpty`).
 * - onChange(minutes | null, error | null): fired on every edit. `error` is the reason text, then `minutes` is null and
 *   must not be stored; without error `minutes` is the total (null when both boxes are empty and `allowEmpty`).
 * - allowEmpty (boolean, default false): both boxes empty means « no value » (null) instead of 0.
 * - placeholderMinutes (number, optional): shown inside the empty boxes (allowEmpty only).
 * - max (number, default 1440): the largest total, in minutes; the hours box stops at its whole hours.
 * - helperText (string): shown under a valid field, followed by the reading « 5 h 00 (300 min) ».
 * - error (string, optional): a reason from the caller (a cross-field rule or the server), shown in red.
 */
const parsePart = (text) => (text.trim() === '' ? 0 : (/^\d+$/.test(text.trim()) ? Number(text) : NaN));
const readable = (minutes) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;

function read(hours, minutes, { allowEmpty, max }) {
  if (allowEmpty && hours.trim() === '' && minutes.trim() === '') return { value: null, error: null };
  const h = parsePart(hours);
  const m = parsePart(minutes);
  const maxHours = Math.floor(max / 60);
  let error = null;
  if (Number.isNaN(h) || Number.isNaN(m)) error = 'Nombre entier attendu';
  else if (h > maxHours) error = `${maxHours} h au plus`;
  else if (m > 59) error = 'Minutes : 0 à 59';
  else if (h * 60 + m > max) error = `${readable(max)} au plus`;
  return error ? { value: null, error } : { value: h * 60 + m, error: null };
}

const split = (value) => (value == null ? ['', ''] : [String(Math.floor(value / 60)), String(value % 60)]);

export default function DurationField({
  label, value, onChange, allowEmpty = false, placeholderMinutes, max = 1440, helperText, error,
}) {
  const [hours, setHours] = useState(() => split(value)[0]);
  const [minutes, setMinutes] = useState(() => split(value)[1]);
  const local = read(hours, minutes, { allowEmpty, max });

  // A value that changes from outside (a record loaded) replaces the text; the caller echoing what was typed does not.
  useEffect(() => {
    if (local.error || local.value === (value ?? null)) return;
    [setHours, setMinutes].forEach((set, i) => set(split(value)[i]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // A stored value already out of bounds (set before the bounds existed) is reported at once, so the save is blocked.
  useEffect(() => {
    if (local.error) onChange(null, local.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const edit = (nextHours, nextMinutes) => {
    setHours(nextHours);
    setMinutes(nextMinutes);
    const next = read(nextHours, nextMinutes, { allowEmpty, max });
    onChange(next.value, next.error);
  };

  const reason = local.error || error;
  const reading = local.value == null ? '' : ` · ${readable(local.value)} (${local.value} min)`;
  const [placeholderHours, placeholderMins] = placeholderMinutes == null ? [undefined, undefined] : split(placeholderMinutes);
  const box = (part, text, unit, placeholder, onText) => (
    <TextField
      size="small"
      value={text}
      error={Boolean(reason)}
      placeholder={placeholder}
      onChange={(e) => onText(e.target.value)}
      sx={{ flex: 1, minWidth: 0 }}
      slotProps={{
        input: { endAdornment: <InputAdornment position="end">{unit}</InputAdornment> },
        htmlInput: { inputMode: 'numeric', 'aria-label': `${label}, ${part}` },
      }}
    />
  );

  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>{label}</Typography>
      <Box sx={{ display: 'flex', gap: 1 }}>
        {box('heures', hours, 'h', placeholderHours, (t) => edit(t, minutes))}
        {box('minutes', minutes, 'min', placeholderMins, (t) => edit(hours, t))}
      </Box>
      <FormHelperText error={Boolean(reason)} sx={{ mx: 0 }}>
        {reason || `${helperText || ''}${reading}`.replace(/^ · /, '')}
      </FormHelperText>
    </Box>
  );
}
