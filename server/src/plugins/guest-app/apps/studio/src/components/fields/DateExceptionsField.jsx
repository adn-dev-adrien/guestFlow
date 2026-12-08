/**
 * `dateExceptions` (rule 7): the days that differ from the week — a closed day (« Fermer ce jour ») or other ranges (« Horaires différents »). A date is added from
 * a date input; each exception can be opened with ranges or removed. Words are `field.props`; the exceptions follow the scope of the screen's hours: inert while a lodging
 * only follows the shared ones (`ctx.shared.followsShared`).
 */
import { useState } from 'react';
import {
  Box, Button, Chip, IconButton, TextField, Tooltip, Typography,
} from '@mui/material';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import ScheduleIcon from '@mui/icons-material/Schedule';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import RangesEditor from '../RangesEditor';

/** « mar. 3 nov. 2031 » for an exception's date (`YYYY-MM-DD`, read as a calendar day). */
function dayLabel(ymd) {
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(`${ymd}T12:00:00Z`));
}

export default function DateExceptionsField({
  field, value, onChange, error, ctx,
}) {
  const { props } = field;
  const [newDate, setNewDate] = useState('');
  const exceptions = value || [];
  const weekly = ctx.fieldsOfType('weeklyHours')[0];
  const scope = weekly ? ctx.draft[weekly.props.scopeField] : 'shared';
  const own = weekly ? Boolean(ctx.draft[weekly.props.ownField]) : false;
  const editable = scope === 'shared' || !ctx.shared.followsShared || own;
  const closedWord = weekly ? weekly.props.closedLabel.replace(/\.$/, '') : '';

  const setException = (date, next) => onChange(exceptions.map((e) => (e.date === date ? next : e)));
  const add = (closed) => {
    if (!newDate || exceptions.some((e) => e.date === newDate)) return;
    const next = closed ? { date: newDate, closed: true } : { date: newDate, ranges: props.defaultRanges.map((r) => ({ ...r })) };
    onChange([...exceptions, next].sort((a, b) => a.date.localeCompare(b.date)));
    setNewDate('');
  };

  return (
    <Box sx={{ display: 'grid', gap: 1.5, opacity: editable ? 1 : 0.6 }} inert={!editable}>
      {error ? <Typography variant="body2" color="error">{error}</Typography> : null}
      {!exceptions.length ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{props.emptyNote}</Typography> : null}
      {exceptions.map((e) => (
        <Box key={e.date} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 44px', sm: '160px 1fr 44px' }, gap: 1, alignItems: 'center', py: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Typography sx={{ fontWeight: 600 }}>{dayLabel(e.date)}</Typography>
          <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' }, gridRow: { xs: 2, sm: 'auto' } }}>
            {e.closed ? (
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip icon={<EventBusyIcon />} label={closedWord} />
                <Button onClick={() => setException(e.date, { date: e.date, ranges: props.defaultRanges.map((r) => ({ ...r })) })} sx={{ minHeight: 44 }}>{props.openLabel}</Button>
              </Box>
            ) : (
              <RangesEditor ranges={e.ranges} label={dayLabel(e.date)} onChange={(ranges) => setException(e.date, { date: e.date, ranges })} />
            )}
          </Box>
          <Tooltip title={props.removeLabel}>
            <IconButton aria-label={`${props.removeLabel} du ${dayLabel(e.date)}`} onClick={() => onChange(exceptions.filter((x) => x.date !== e.date))} sx={{ width: 44, height: 44 }}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      ))}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField type="date" size="small" label={props.dateLabel} value={newDate} onChange={(ev) => setNewDate(ev.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <Button variant="outlined" startIcon={<EventBusyIcon />} disabled={!newDate} onClick={() => add(true)} sx={{ minHeight: 44 }}>{props.closeLabel}</Button>
        <Button variant="outlined" startIcon={<ScheduleIcon />} disabled={!newDate} onClick={() => add(false)} sx={{ minHeight: 44 }}>{props.differentLabel}</Button>
      </Box>
    </Box>
  );
}
