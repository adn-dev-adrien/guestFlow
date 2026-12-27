import React, {
  useCallback, useEffect, useRef, useState,
} from 'react';
import {
  Alert, Box, Button, CircularProgress, Stack, Typography,
} from '@mui/material';
import { api, usePlugin } from '../sdk';
import DayStrip from './DayStrip';

/**
 * SasBathPage — the « Bain nordique » page of the property arrival SAS (specs/sas/arrival-sas-rework.md rules 22-25).
 *
 * Booked: each session in large type (day, time), the party and the length, and « Changer ». Not booked (hours sold or offered and not placed):
 * a reminder with « Planifier » and « Plus tard ». « Changer » / « Planifier » opens the planning inside this page: the guest app's own days, slots and prices
 * (`/api/guest-app/reservations/:id/bath/shifts`), every slot saying what it adds (« Soirée · +10 € », « Inclus ») or why it cannot be chosen. It derives nothing:
 * the server classifies the slots, quotes the supplement before the confirmation and judges slot and price again on write (409 `SLOT_UNAVAILABLE`, `PRICE_CHANGED`).
 * Confirming writes the session at once; the SAS data is read again (`onRefresh`) so the recap shows the supplement, and the page goes back to its booked view.
 * A session that heats or has started is moved after the server's warning (409 `SESSION_HEATING` / `SESSION_STARTED`, its words in `warning`): « Déplacer quand même » asks again
 * with `force: true`, which lifts that refusal only. Every label (day, hour, length, party) is the server's.
 *
 * It plans through the guest app's routes: without the guest app live the page is read-only (the booked view, the reminder), with no « Changer » / « Planifier » / « Plus tard ».
 *
 * Props: `data` (`pluginData['hourly-resources']` of the SAS: `{ resources: [{ resourceId, name, hoursRemaining, sessions: [{ date, dayLabel, start, startLabel, durationLabel, end }] }], persons, personsLabel }`),
 * `reservationId`, `onRefresh`.
 */

const TEXT = {
  title: 'Séances',
  planned: 'Séance prévue',
  change: 'Changer',
  included: 'Inclus dans le séjour.',
  plan: 'Planifier',
  later: 'Plus tard',
  postponed: 'À planifier plus tard.',
  cancel: 'Annuler',
  saved: 'Séance enregistrée.',
  loading: 'Chargement du planning…',
  loadFailed: 'Le planning n’a pas pu être chargé.',
  priceChanged: 'Le prix a changé. Vérifiez le nouveau montant avant de confirmer.',
  slotGone: 'Ce créneau n’est plus disponible.',
  writeFailed: 'Enregistrement impossible.',
  unavailable: (slot) => `${slot.label} indisponible : ${String(slot.reasonLabel).toLowerCase()}.`,
  confirm: (day, slot) => `Confirmer ${day} · ${slot.startLabel}`,
  moveAnyway: 'Déplacer quand même',
};

const figure = { fontVariantNumeric: 'tabular-nums' };
const dayOf = (date, days) => (days.find((d) => d.date === date) || {}).label || date;

function SlotGrid({ slots, selected, onPick }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 0.75, my: 1 }}>
      {slots.map((slot) => {
        const isSelected = selected === slot.start;
        return (
          <Button
            key={slot.start}
            variant={isSelected ? 'contained' : 'outlined'}
            color={slot.unavailable ? 'inherit' : 'primary'}
            aria-disabled={slot.unavailable ? 'true' : undefined}
            aria-pressed={isSelected}
            onClick={() => onPick(slot)}
            sx={{
              minHeight: 44, flexDirection: 'column', textTransform: 'none', lineHeight: 1.2, px: 0.5, ...figure,
              ...(slot.unavailable ? { bgcolor: 'action.hover', color: 'text.disabled', borderColor: 'divider', cursor: 'not-allowed' } : {}),
            }}
          >
            <Typography component="span" variant="body2" sx={{ fontWeight: 600, ...figure }}>{slot.startLabel}</Typography>
            <Typography component="span" variant="caption" sx={{ fontSize: 11, opacity: 0.85 }}>{slot.pickLabel}</Typography>
          </Button>
        );
      })}
    </Box>
  );
}

function Planner({ reservationId, resource, session, onDone, onCancel }) {
  const [plan, setPlan] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [activeDate, setActiveDate] = useState('');
  const [pick, setPick] = useState(null);
  const [quote, setQuote] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [forced, setForced] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const call = (path, options) => api.pluginRequest(`/guest-app/reservations/${reservationId}/bath/${path}`, options);
  const target = (slot, date) => (session
    ? { resourceId: resource.resourceId, date: session.date, start: session.start, to: slot.start, toDate: date }
    : { resourceId: resource.resourceId, to: slot.start, toDate: date });

  const load = useCallback(async () => {
    try {
      const query = `resourceId=${resource.resourceId}${session ? `&date=${session.date}&start=${session.start}` : ''}`;
      const found = await api.pluginRequest(`/guest-app/reservations/${reservationId}/bath/shifts?${query}`);
      setPlan(found);
      setLoadError(false);
      setActiveDate((current) => (found.days.some((d) => d.date === current) ? current : ((found.days.find((d) => d.available) || found.days[0] || {}).date || '')));
    } catch {
      setLoadError(true);
    }
  }, [reservationId, resource.resourceId, session]);

  useEffect(() => { load(); }, [load]);

  const isWarning = (e) => e.code === 'SESSION_HEATING' || e.code === 'SESSION_STARTED';

  const ask = async (slot, date, force) => {
    setQuote(null);
    seq.current += 1;
    const mine = seq.current;
    try {
      const answer = await call('move/quote', { method: 'POST', body: { ...target(slot, date), ...(force ? { force: true } : {}) } });
      if (mine === seq.current) setQuote(answer);
    } catch (e) {
      if (mine !== seq.current) return;
      if (isWarning(e)) {
        setWarning(e.warning || e.message || '');
        return;
      }
      setPick(null);
      setError(e.message || TEXT.writeFailed);
    }
  };

  const choose = async (slot) => {
    setError('');
    setWarning('');
    setForced(false);
    if (slot.unavailable) {
      setPick(null);
      setQuote(null);
      setNotice(TEXT.unavailable(slot));
      return;
    }
    setNotice('');
    setPick({ date: activeDate, slot });
    await ask(slot, activeDate, false);
  };

  const moveAnyway = async () => {
    setWarning('');
    setForced(true);
    await ask(pick.slot, pick.date, true);
  };

  const confirm = async () => {
    if (!pick || !quote) return;
    setBusy(true);
    setError('');
    try {
      await call('move', { method: 'POST', body: { ...target(pick.slot, pick.date), acceptedTotal: quote.total, ...(forced ? { force: true } : {}) } });
      await onDone();
    } catch (e) {
      if (isWarning(e)) {
        setQuote(null);
        setForced(false);
        setWarning(e.warning || e.message || '');
      } else if (e.code === 'PRICE_CHANGED') {
        setQuote({
          total: e.total, totalLabel: e.totalLabel, supplementNotice: e.supplementNotice, bathNotice: e.bathNotice,
        });
        setError(TEXT.priceChanged);
      } else {
        setPick(null);
        setQuote(null);
        setError(e.code === 'SLOT_UNAVAILABLE' || e.code === 'SLOT_TAKEN' ? TEXT.slotGone : (e.message || TEXT.writeFailed));
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <Alert severity="error" action={<Button color="inherit" size="small" onClick={load}>Réessayer</Button>}>{TEXT.loadFailed}</Alert>
    );
  }
  if (!plan) {
    return <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 2 }}><CircularProgress size={18} /><Typography variant="body2">{TEXT.loading}</Typography></Stack>;
  }
  const day = plan.days.find((d) => d.date === activeDate);
  return (
    <Box>
      {plan.notice && <Alert severity="info" sx={{ mb: 1 }}>{plan.notice}</Alert>}
      {plan.message && !plan.movable && <Alert severity="warning" sx={{ mb: 1 }}>{plan.message}</Alert>}
      <DayStrip
        days={plan.days.map((d) => ({ date: d.date, label: d.label, dimmed: !d.available }))}
        activeDate={activeDate}
        onPick={(date) => { setActiveDate(date); setPick(null); setQuote(null); setNotice(''); setError(''); setWarning(''); setForced(false); }}
      />
      {day && !day.available && day.reasonLabel && <Typography variant="body2" color="text.secondary">{day.reasonLabel}</Typography>}
      {day && <SlotGrid slots={day.slots} selected={pick && pick.date === activeDate ? pick.slot.start : null} onPick={choose} />}
      <Box aria-live="polite">
        {notice && <Alert severity="error" sx={{ mt: 1 }}>{notice}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
        {warning && (
          <Alert severity="warning" sx={{ mt: 1 }} action={<Button color="inherit" size="small" sx={{ minHeight: 44 }} onClick={moveAnyway}>{TEXT.moveAnyway}</Button>}>{warning}</Alert>
        )}
        {quote && quote.supplementNotice && <Alert severity="warning" sx={{ mt: 1 }}>{quote.supplementNotice}</Alert>}
        {quote && quote.bathNotice && <Alert severity="info" sx={{ mt: 1 }}>{quote.bathNotice}</Alert>}
      </Box>
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1} sx={{ mt: 2, justifyContent: 'flex-end' }}>
        <Button onClick={onCancel} disabled={busy} sx={{ minHeight: 44 }}>{TEXT.cancel}</Button>
        <Button variant="contained" onClick={confirm} disabled={!pick || !quote || busy} sx={{ minHeight: 44 }}>
          {pick ? TEXT.confirm(dayOf(pick.date, plan.days), pick.slot) : 'Confirmer'}
        </Button>
      </Stack>
    </Box>
  );
}

function BookedSession({ session, personsLabel, onChange = null }) {
  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
      <Typography variant="caption" color="text.secondary">{TEXT.planned}</Typography>
      <Typography variant="h5" component="p" sx={{ fontWeight: 600, textTransform: 'capitalize', ...figure }}>
        {session.dayLabel} · {session.startLabel}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={figure}>
        {personsLabel ? `${personsLabel} · ` : ''}{session.durationLabel}
      </Typography>
      {onChange && <Button onClick={onChange} sx={{ mt: 1, minHeight: 44 }} variant="outlined">{TEXT.change}</Button>}
    </Box>
  );
}

export default function SasBathPage({ reservationId, data, onRefresh }) {
  const resources = (data && data.resources) || [];
  const personsLabel = (data && data.personsLabel) || '';
  const planning = usePlugin('guest-app');
  const [editing, setEditing] = useState(null);
  const [postponed, setPostponed] = useState({});
  const [saved, setSaved] = useState(false);

  const done = async () => {
    await onRefresh();
    setEditing(null);
    setSaved(true);
  };

  return (
    <Stack spacing={2}>
      <Typography variant="sectionHeader" component="h3">{resources.length === 1 ? resources[0].name : TEXT.title}</Typography>
      {saved && !editing && <Alert severity="success" onClose={() => setSaved(false)}>{TEXT.saved}</Alert>}
      {resources.map((resource) => {
        const open = editing && editing.resourceId === resource.resourceId ? editing : null;
        const sessions = resource.sessions || [];
        const toPlace = Number(resource.hoursRemaining) > 0;
        return (
          <Stack key={resource.resourceId} spacing={1.5}>
            {resources.length > 1 && <Typography sx={{ fontWeight: 600 }}>{resource.name}</Typography>}
            {sessions.map((session) => (open && open.session && open.session.date === session.date && open.session.start === session.start ? (
              <Box key={`${session.date}|${session.start}`} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
                <Planner reservationId={reservationId} resource={resource} session={session} onDone={done} onCancel={() => setEditing(null)} />
              </Box>
            ) : (
              <BookedSession
                key={`${session.date}|${session.start}`}
                session={session}
                personsLabel={personsLabel}
                onChange={planning ? () => { setSaved(false); setEditing({ resourceId: resource.resourceId, session }); } : null}
              />
            )))}
            {toPlace && (open && !open.session ? (
              <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
                <Planner reservationId={reservationId} resource={resource} session={null} onDone={done} onCancel={() => setEditing(null)} />
              </Box>
            ) : (
              <Alert
                severity={postponed[resource.resourceId] ? 'info' : 'warning'}
                action={planning && postponed[resource.resourceId]
                  ? <Button color="inherit" size="small" sx={{ minHeight: 44 }} onClick={() => { setSaved(false); setEditing({ resourceId: resource.resourceId, session: null }); }}>{TEXT.plan}</Button>
                  : null}
              >
                {postponed[resource.resourceId] ? TEXT.postponed : (<><b>{`${resource.name} : aucune séance planifiée.`}</b> {TEXT.included}</>)}
              </Alert>
            ))}
            {planning && toPlace && !postponed[resource.resourceId] && !(open && !open.session) && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <Button variant="contained" sx={{ minHeight: 44 }} onClick={() => { setSaved(false); setEditing({ resourceId: resource.resourceId, session: null }); }}>{TEXT.plan}</Button>
                <Button sx={{ minHeight: 44 }} onClick={() => setPostponed((p) => ({ ...p, [resource.resourceId]: true }))}>{TEXT.later}</Button>
              </Stack>
            )}
          </Stack>
        );
      })}
    </Stack>
  );
}
