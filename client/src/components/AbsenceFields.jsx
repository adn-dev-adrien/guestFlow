/**
 * AbsenceFields — the absence dialog's fields (specs/pricing/hourly-absences.md rules 1, 16; specs/pricing/closures-absences-split.md
 * rules 11-13): label, departure and return (date and hour), the effect lines the server words, and what is already booked inside.
 * It warns and never blocks the save; a return that does not follow the departure is refused under its field.
 *
 * Props:
 *   value:    { label, startDay, startTime, endDay, endTime }  `YYYY-MM-DD` and `HH:MM`, '' while unset
 *   onChange: (patch) => void                                   the fields that changed
 *   newTab:   boolean                                           how « Ouvrir » leaves (see ConflictList)
 *   editId:   number | null                                     the absence being edited, read at its typed dates
 */
import React, { useEffect, useState } from 'react';
import { Box, TextField, Typography } from '@mui/material';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import dayjs from 'dayjs';
import TimeField from './TimeField';
import EffectLines from './EffectLines';
import ConflictList from './ConflictList';
import { calendarApi } from '../services/calendarApi';

export const absenceMoments = ({ startDay, startTime, endDay, endTime }) => ({
  startAt: startDay && startTime ? `${startDay}T${startTime}` : '',
  endAt: endDay && endTime ? `${endDay}T${endTime}` : '',
});

const NOTHING = { sessions: [], orders: [], effects: [] };
const TITLE = 'Déjà réservé pendant cette absence';
const toIso = (d) => (d && d.isValid() ? d.format('YYYY-MM-DD') : '');

function Moment({ name, day, time, minDay, error, onDay, onTime }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 1 }}>
      <Box sx={{ flex: 3, minWidth: 0 }}>
        <DatePicker
          label={name}
          value={day ? dayjs(day) : null}
          onChange={(value) => onDay(toIso(value))}
          minDate={minDay ? dayjs(minDay) : undefined}
          format="DD/MM/YYYY"
          slotProps={{ textField: { fullWidth: true, error: Boolean(error), helperText: error || undefined } }}
        />
      </Box>
      <TimeField
        label={`Heure de ${name.toLowerCase()}`}
        value={time}
        onChange={(e) => onTime(e.target.value)}
        sx={{ flex: 2, minWidth: 0 }}
      />
    </Box>
  );
}

export default function AbsenceFields({ value, onChange, newTab, editId = null }) {
  const [found, setFound] = useState(NOTHING);
  const { startAt, endAt } = absenceMoments(value);

  useEffect(() => {
    setFound(NOTHING);
    if (!startAt || !endAt || startAt >= endAt) return undefined;
    let stale = false;
    // The list only informs: a failed look leaves it out, the save is not concerned.
    Promise.resolve(calendarApi.getAbsenceConflicts({ startAt, endAt, ...(editId ? { excludeId: editId } : {}) }))
      .then((answer) => { if (!stale) setFound({ ...NOTHING, ...(answer || {}) }); })
      .catch(() => {});
    return () => { stale = true; };
  }, [startAt, endAt, editId]);

  const any = found.sessions.length > 0 || found.orders.length > 0;
  const reversed = Boolean(startAt && endAt && startAt >= endAt);

  return (
    <>
      <TextField label="Libellé" value={value.label} onChange={(e) => onChange({ label: e.target.value })} fullWidth />
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 2 }}>
        <Moment
          name="Départ"
          day={value.startDay}
          time={value.startTime}
          onDay={(startDay) => onChange({ startDay, ...(!value.endDay || value.endDay < startDay ? { endDay: startDay } : {}) })}
          onTime={(startTime) => onChange({ startTime })}
        />
        <Moment
          name="Retour"
          day={value.endDay}
          time={value.endTime}
          minDay={value.startDay}
          error={reversed ? 'Le retour suit le départ.' : ''}
          onDay={(endDay) => onChange({ endDay })}
          onTime={(endTime) => onChange({ endTime })}
        />
      </Box>
      {reversed ? null : <EffectLines lines={found.effects} />}
      {any ? (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{TITLE}</Typography>
          <ConflictList
            severity="warning"
            groups={[
              { title: 'Séances de bain', items: found.sessions },
              { title: 'Commandes à livrer', items: found.orders },
            ]}
            newTab={newTab}
          />
        </>
      ) : null}
    </>
  );
}
