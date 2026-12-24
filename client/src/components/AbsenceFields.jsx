/**
 * AbsenceFields — the « À l'heure » half of the closures dialog (specs/pricing/hourly-absences.md rules 1, 16):
 * label, start and end (date and hour), and what is already booked inside, as the server answers it.
 * It warns and never blocks the save.
 *
 * Props:
 *   value:    { label, startDay, startTime, endDay, endTime }  `YYYY-MM-DD` and `HH:MM`, '' while unset
 *   onChange: (patch) => void                                   the fields that changed
 *   newTab:   boolean                                           how « Ouvrir » leaves (see ConflictList)
 */
import React, { useEffect, useState } from 'react';
import { Box, TextField, Typography } from '@mui/material';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import dayjs from 'dayjs';
import TimeField from './TimeField';
import ConflictList from './ConflictList';
import { calendarApi } from '../services/calendarApi';

export const absenceMoments = ({ startDay, startTime, endDay, endTime }) => ({
  startAt: startDay && startTime ? `${startDay}T${startTime}` : '',
  endAt: endDay && endTime ? `${endDay}T${endTime}` : '',
});

const NOTHING = { sessions: [], orders: [] };
const TITLE = 'Déjà réservé pendant cette absence';
const toIso = (d) => (d && d.isValid() ? d.format('YYYY-MM-DD') : '');

function Moment({ name, day, time, minDay, onDay, onTime }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 1 }}>
      <Box sx={{ flex: 3, minWidth: 0 }}>
        <DatePicker
          label={name}
          value={day ? dayjs(day) : null}
          onChange={(value) => onDay(toIso(value))}
          minDate={minDay ? dayjs(minDay) : undefined}
          format="DD/MM/YYYY"
          slotProps={{ textField: { fullWidth: true } }}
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

export default function AbsenceFields({ value, onChange, newTab }) {
  const [found, setFound] = useState(NOTHING);
  const { startAt, endAt } = absenceMoments(value);

  useEffect(() => {
    setFound(NOTHING);
    if (!startAt || !endAt || startAt >= endAt) return undefined;
    let stale = false;
    // The list only informs: a failed look leaves it out, the save is not concerned.
    Promise.resolve(calendarApi.getAbsenceConflicts({ startAt, endAt }))
      .then((answer) => { if (!stale) setFound({ ...NOTHING, ...(answer || {}) }); })
      .catch(() => {});
    return () => { stale = true; };
  }, [startAt, endAt]);

  const any = found.sessions.length > 0 || found.orders.length > 0;

  return (
    <>
      <TextField label="Libellé" value={value.label} onChange={(e) => onChange({ label: e.target.value })} fullWidth />
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 2 }}>
        <Moment
          name="Début"
          day={value.startDay}
          time={value.startTime}
          onDay={(startDay) => onChange({ startDay, ...(!value.endDay || value.endDay < startDay ? { endDay: startDay } : {}) })}
          onTime={(startTime) => onChange({ startTime })}
        />
        <Moment
          name="Fin"
          day={value.endDay}
          time={value.endTime}
          minDay={value.startDay}
          onDay={(endDay) => onChange({ endDay })}
          onTime={(endTime) => onChange({ endTime })}
        />
      </Box>
      <Typography variant="body2" color="text.secondary">
        Les séances de bain à allumer pendant l&apos;absence sont bloquées aussi.
      </Typography>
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
