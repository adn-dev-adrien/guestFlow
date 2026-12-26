// The session editor of a resource sold by the hour, under its line on the fiche
// (specs/plugins/plugins-phase-3c-hourly-resources.md rule 21; the feature is specs/resources/resource-hourly-scheduling.md
// §3.2): sessions on the stay's days, slot-stepped, priced by the server.
import React, { useEffect, useState } from 'react';
import {
  Box, Typography, Stack, Button, TextField, MenuItem, } from '@mui/material';
import { api, QuantityField } from '../sdk';
import { countLabel } from './equipmentWords';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import {
  enumerateStayDates, timeOptions, toMinutes, minutesToTime, dayWindow, nextFreeSession,
} from './resourceSessions';
import IconAction from '../../components/IconAction';

// French day-of-week + date label (e.g. « lun. 7 juil. »).
function dateLabel(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return iso || '';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}

// Rule 19 of specs/resources/per-person-equipment.md — the price of a count is the server's sentence (« 2 × 8 € = 16 € »), never computed here. `label` is null when the resource has no equipment.
function EquipmentCount({
  resourceId, propertyId, label, count, max, disabled, onCommit,
}) {
  const [text, setText] = useState('');
  useEffect(() => {
    let current = true;
    if (!(count > 0)) { setText(''); return undefined; }
    api.getResourceEquipmentPrice(resourceId, count, ...(propertyId != null ? [propertyId] : [])).then((answer) => { if (current) setText(answer.text || ''); }).catch(() => { if (current) setText(''); });
    return () => { current = false; };
  }, [resourceId, propertyId, count]);
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <QuantityField
        size="small" label={countLabel(label)} value={count} min={0} max={max} onCommit={onCommit} disabled={disabled} sx={{ width: 150 }}
        decrementLabel={`Retirer un ${label.toLowerCase()}`} incrementLabel={`Ajouter un ${label.toLowerCase()}`}
      />
      {text && <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{text}</Typography>}
    </Stack>
  );
}

// `sessionPlacements` is the server's flag of the stored sessions off the grid (`{ 'date|start|end': 'chained' | 'offGrid' }`); `storedSessions` the sessions the fiche was loaded with.
export default function ResourceSessionsPicker({ resource, sessions: given, sessionPlacements, storedSessions, stay, onSessionsChange, disabled }) {
  const sessions = Array.isArray(given) ? given : [];
  const days = enumerateStayDates(stay.startDate, stay.endDate);
  const times = timeOptions(resource.openTime, resource.closeTime, resource.slotDuration);
  const minMinutes = Math.max(0, Number(resource.minimumUsageMinutes || 0));
  const slot = Math.max(1, Number(resource.slotDuration || 30));
  // The length of a first session is the server's (the larger of the step and the minimum): any other length is refused there.
  const firstDur = Number(resource.firstSessionMinutes) || 60;
  const closeMin = toMinutes(resource.closeTime || '22:00');
  // End of a session given its start: start + the first whole hour, clamped to the closing time.
  const endForStart = (start) => minutesToTime(Math.min(closeMin, toMinutes(start) + firstDur));

  const [equipmentLabel, setEquipmentLabel] = useState(null);
  useEffect(() => {
    let current = true;
    if (!resource.equipmentArticleRef) { setEquipmentLabel(null); return undefined; }
    api.getResourceEquipmentPrice(resource.id, 0, ...(stay.propertyId != null ? [stay.propertyId] : [])).then((answer) => { if (current) setEquipmentLabel(answer.label || null); }).catch(() => { if (current) setEquipmentLabel(null); });
    return () => { current = false; };
  }, [resource.id, resource.equipmentArticleRef, stay.propertyId]);
  const maxCount = Number(resource.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : 20;
  const updateSession = (idx, patch) => onSessionsChange(sessions.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  const removeSession = (idx) => onSessionsChange(sessions.filter((_, i) => i !== idx));
  // Picking a start auto-sets the end to start + 1 h (the first whole hour).
  const setStart = (idx, start) => updateSession(idx, { start, end: endForStart(start) });
  const windowOf = (date) => dayWindow(date, { stay, openTime: resource.openTime, closeTime: resource.closeTime });
  // Rule 31 — the proposed session is the first free slot of the stay, after the check-in on arrival
  // day; none left → the button is disabled.
  const proposed = nextFreeSession({
    days, times, sessions, durationMinutes: firstDur, stay, openTime: resource.openTime, closeTime: resource.closeTime,
  });
  const addSession = () => {
    if (proposed) onSessionsChange([...sessions, proposed]);
  };
  // A stored session always reads its own hours: the grid plus its start and end, flagged by the server when it is not on the grid.
  const withStored = (value) => (value && !times.includes(value) ? [...times, value].sort() : times);
  const flagOf = (s) => ({ chained: 'enchaîne', offGrid: 'hors grille' }[(sessionPlacements || {})[`${String(s.date).slice(0, 10)}|${s.start}|${s.end}`]] || null);
  const sessionKey = (s) => `${String(s.date).slice(0, 10)}|${s.start}|${s.end}`;
  const storedKeys = new Set((Array.isArray(storedSessions) ? storedSessions : []).map(sessionKey));
  // A stored session below a minimum raised since is kept as stored (rule 19): only a moved one is judged by today's minimum; the server stays the authority.
  const isInvalid = (s) => {
    const dur = toMinutes(s.end) - toMinutes(s.start);
    return dur <= 0 || (minMinutes > 0 && dur < minMinutes && !storedKeys.has(sessionKey(s)));
  };
  // The ends a session offers: its start + whole steps within its day's window (a chained start is not on the grid), plus its own stored end.
  const endOptionsOf = (s) => {
    const options = new Set(times);
    const last = Math.min(closeMin, windowOf(s.date).hi);
    for (let t = toMinutes(s.start) + slot; t <= last; t += slot) options.add(minutesToTime(t));
    if (s.end) options.add(s.end);
    return [...options].sort();
  };

  return (
    <Box sx={{ mt: 1, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>Séances</Typography>
        <Typography variant="caption" color="text.secondary">{resource.openTime}–{resource.closeTime} • pas {slot} min</Typography>
      </Stack>
      <Stack spacing={1}>
        {sessions.length === 0 && (
          <Typography variant="caption" color="text.secondary">Aucune séance.</Typography>
        )}
        {sessions.map((s, idx) => {
          const flag = flagOf(s);
          return (
          <Stack key={idx} direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
            <TextField
              select size="small" label="Jour" value={days.includes(s.date) ? s.date : ''}
              onChange={(e) => updateSession(idx, { date: e.target.value })}
              disabled={disabled} sx={{ minWidth: 150 }}
            >
              {days.map((d) => <MenuItem key={d} value={d} sx={{ textTransform: 'capitalize' }}>{dateLabel(d)}</MenuItem>)}
            </TextField>
            <TextField
              select size="small" label="Début" value={s.start || ''}
              onChange={(e) => setStart(idx, e.target.value)}
              disabled={disabled} sx={{ width: 110 }}
            >
              {/* A start that can't fit the first whole hour in its day's window is disabled. */}
              {withStored(s.start).map((t) => (
                <MenuItem
                  key={t}
                  value={t}
                  disabled={t !== s.start && (toMinutes(t) + firstDur > Math.min(closeMin, windowOf(s.date).hi) || toMinutes(t) < windowOf(s.date).lo)}
                >
                  {t}{t === s.start && flag ? ` · ${flag}` : ''}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select size="small" label="Fin" value={s.end || ''}
              onChange={(e) => updateSession(idx, { end: e.target.value })}
              error={isInvalid(s)}
              helperText={isInvalid(s) ? `min. ${Math.round(minMinutes / 60 * 10) / 10} h` : ''}
              disabled={disabled} sx={{ width: 110 }}
            >
              {/* End options before « début + 1 h » are greyed out; the Select opens centred on the
                  current value (MUI scrolls the selected item into view). */}
              {endOptionsOf(s).map((t) => (
                <MenuItem key={t} value={t} disabled={t !== s.end && (toMinutes(t) < toMinutes(s.start) + firstDur || toMinutes(t) > windowOf(s.date).hi || (toMinutes(t) - toMinutes(s.start)) % slot !== 0)}>
                  {t}
                </MenuItem>
              ))}
            </TextField>
            {equipmentLabel && (
              <EquipmentCount
                resourceId={resource.id} propertyId={stay.propertyId} label={equipmentLabel} count={Number(s.equipment) || 0} max={maxCount} disabled={disabled}
                onCommit={(count) => updateSession(idx, { equipment: count })}
              />
            )}
            <IconAction size="small" color="error" onClick={() => removeSession(idx)} disabled={disabled} label="Retirer la séance">
              <DeleteIcon fontSize="small" />
            </IconAction>
          </Stack>
          );
        })}
        <Button size="small" startIcon={<AddIcon />} onClick={addSession} disabled={disabled || !proposed} sx={{ alignSelf: 'flex-start' }}>
          Ajouter une séance
        </Button>
      </Stack>
    </Box>
  );
}
