/**
 * WeekendWindowField — the weekend of an hourly resource, a window of the week (specs/resources/hourly-weekend-window.md rules 11-13): « Du [day] [time] au [day] [time] », a « Jours fériés et
 * leur veille » checkbox, the server's sentence that says it, and a note that what is already sold keeps its rule. Nothing here judges the window or words it: each change asks the server
 * (`api.describeResourceWeekendWindow`) for the sentence and the refusal, the save judges it again.
 * Props: `value` ({ startDay, startTime, endDay, endTime, holidays } | null — none yet: the server answers the window in force), `onChange(window)`, `eveningStart` ('HH:MM' | ''), `error`
 * (a refusal of the save, drawn under the field). « Du » and « au » are always two lines (the editor is a side drawer); on a phone every control stacks at the full width, 16 px text (no zoom).
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Checkbox, FormControlLabel, MenuItem, TextField, Typography,
} from '@mui/material';
import { api, FieldNote } from '../sdk';

// Monday first, as a week reads in France; the value is the JS weekday (0 = Sunday).
const DAYS = [[1, 'lundi'], [2, 'mardi'], [3, 'mercredi'], [4, 'jeudi'], [5, 'vendredi'], [6, 'samedi'], [0, 'dimanche']];
const KEPT = 'Les séances déjà réservées et les bons déjà vendus gardent la règle avec laquelle ils ont été vendus.';

function Side({
  label, day, time, onDay, onTime, invalid,
}) {
  const dayLabel = label === 'Du' ? 'Jour de début' : 'Jour de fin';
  const timeLabel = label === 'Du' ? 'Heure de début' : 'Heure de fin';
  return (
    <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, flexDirection: { xs: 'column', sm: 'row' }, gap: 1 }}>
      <Typography variant="body2" sx={{ minWidth: 24 }}>{label}</Typography>
      <TextField
        select
        size="small"
        value={day}
        onChange={(e) => onDay(Number(e.target.value))}
        sx={{ minWidth: { sm: 140 } }}
        slotProps={{ select: { SelectDisplayProps: { 'aria-label': dayLabel } } }}
      >
        {DAYS.map(([value, name]) => <MenuItem key={value} value={value}>{name}</MenuItem>)}
      </TextField>
      <TextField
        size="small"
        value={time}
        onChange={(e) => onTime(e.target.value)}
        error={invalid}
        sx={{ width: { xs: '100%', sm: 96 } }}
        slotProps={{ htmlInput: { inputMode: 'numeric', placeholder: 'hh:mm', 'aria-label': timeLabel, style: { fontSize: 16, fontVariantNumeric: 'tabular-nums' } } }}
      />
    </Box>
  );
}

export default function WeekendWindowField({
  value = null, onChange, eveningStart = '', error = '',
}) {
  const [answer, setAnswer] = useState(null);
  const key = JSON.stringify(value);
  useEffect(() => {
    let current = true;
    api.describeResourceWeekendWindow({ hourlyWeekendWindow: value, hourlyEveningStart: eveningStart || null })
      .then((described) => { if (current) setAnswer(described); })
      .catch(() => { if (current) setAnswer(null); });
    return () => { current = false; };
    // `value` is read through its serialised form: a new object with the same content asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, eveningStart]);

  const shown = value || (answer && answer.window);
  if (!shown) return null;
  const refusal = error || (answer && answer.error) || '';
  const patch = (part) => onChange({ ...shown, ...part });

  return (
    <Box role="group" aria-label="Week-end" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>Définition du week-end</Typography>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Side label="Du" day={shown.startDay} time={shown.startTime} onDay={(startDay) => patch({ startDay })} onTime={(startTime) => patch({ startTime })} invalid={Boolean(refusal)} />
        <Side label="au" day={shown.endDay} time={shown.endTime} onDay={(endDay) => patch({ endDay })} onTime={(endTime) => patch({ endTime })} invalid={Boolean(refusal)} />
      </Box>
      <FormControlLabel
        control={<Checkbox size="small" checked={Boolean(shown.holidays)} onChange={(e) => patch({ holidays: e.target.checked })} />}
        label="Jours fériés et leur veille"
      />
      {refusal ? <Typography variant="caption" color="error" role="alert">{refusal}</Typography> : null}
      {!refusal && answer && answer.text ? <Typography variant="body2" aria-live="polite">{answer.text}</Typography> : null}
      <FieldNote>{KEPT}</FieldNote>
    </Box>
  );
}
