/**
 * AbsenceFields — the absence dialog's fields (specs/pricing/hourly-absences.md rules 1, 16; specs/pricing/closures-absences-split.md
 * rules 11-13): label, departure and return (date and hour), the effect lines and group titles the server words (the plugins' own), and what is already booked inside.
 * What is already booked warns and never blocks the save; a range the server would refuse (a return that does not follow the
 * departure, a period already over, an overlap) is said under « Retour » and reported through `onRefusal`.
 *
 * Props:
 *   value:    { label, startDay, startTime, endDay, endTime }  `YYYY-MM-DD` and `HH:MM`, '' while unset
 *   onChange: (patch) => void                                   the fields that changed
 *   newTab:   boolean                                           how « Ouvrir » leaves (see ConflictList)
 *   editId:   number | null                                     the absence being edited, read at its typed dates
 *   onRefusal: (text) => void                                   the server's refusal of the typed range, '' when none
 */
import React, { useEffect, useState } from 'react';
import { Box, TextField, Typography } from '@mui/material';
import DateField from './DateField';
import TimeField from './TimeField';
import EffectLines from './EffectLines';
import ConflictList from './ConflictList';
import { calendarApi } from '../services/calendarApi';

export const absenceMoments = ({ startDay, startTime, endDay, endTime }) => ({
  startAt: startDay && startTime ? `${startDay}T${startTime}` : '',
  endAt: endDay && endTime ? `${endDay}T${endTime}` : '',
});

const NOTHING = { sessions: [], orders: [], effects: [], titles: {}, refusal: '' };
const TITLE = 'Déjà réservé pendant cette absence';

function Moment({ name, day, time, minDay, error, onDay, onTime }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 1 }}>
      <Box sx={{ flex: 3, minWidth: 0 }}>
        <DateField
          label={name}
          value={day}
          onChange={(e) => onDay(e.target.value)}
          slotProps={{ htmlInput: { min: minDay || undefined } }}
          error={Boolean(error)}
          helperText={error || undefined}
          fullWidth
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

export default function AbsenceFields({ value, onChange, newTab, editId = null, onRefusal }) {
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

  const refusal = found.refusal || '';
  useEffect(() => { if (onRefusal) onRefusal(refusal); }, [refusal, onRefusal]);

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
          error={reversed ? 'Le retour suit le départ.' : refusal}
          onDay={(endDay) => onChange({ endDay })}
          onTime={(endTime) => onChange({ endTime })}
        />
      </Box>
      {reversed || refusal ? null : <EffectLines lines={found.effects} />}
      {any ? (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{TITLE}</Typography>
          <ConflictList
            severity="warning"
            groups={[
              { title: found.titles.sessions, items: found.sessions },
              { title: found.titles.orders, items: found.orders },
            ]}
            newTab={newTab}
          />
        </>
      ) : null}
    </>
  );
}
