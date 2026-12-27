/**
 * ResourceBookingForm — the cards of a session fiche that describe the session itself: « Séance », « Client », « Participants » and « Notes »
 * (specs/resources/outside-booking-fiche-page.md rules 1-3, 12, 24, 25; map in §6). Each is a `FicheSectionCard` of the reservation fiche, so sizes and
 * frame come from the shared components. Specific to the session, so it stays in the plugin.
 *
 * Every card reads and writes the form of `useResourceBookingForm` (`form`) and renders what the server answered: refusals are the preview's, the slots are
 * the occupied slots of the day. Nothing here prices anything.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, FormControl, InputLabel, MenuItem, Select, Stack, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  ClientDialog, ClientPickerField, ClientSectionCard, DateField, EMPTY_CLIENT, FicheSectionCard, LanguageBadge, MiniPlanningStrip, OriginBadge, QuantityField, StatusBadge, api, displayDateLong,
  resolveDuplicateClient, useAppDialogs,
} from '../sdk';
import { countLabel } from './equipmentWords';
import {
  TILE_MINUTES, dayTiles, isSlotAvailable, minutesToTime, sessionTiles, stripWindowStart, timeChoices, timeToMinutes,
} from './sessionSlots';

const FIELD_ROW_SX = { display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2 };
const when = (at) => {
  const date = new Date(String(at).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(at) : date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
};

function SeanceStrip({ form, resource, editable }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const visible = narrow ? 4 : 8;
  const { values, patch, occupiedSlots } = form;
  const all = useMemo(() => dayTiles(resource.openTime, resource.closeTime), [resource.openTime, resource.closeTime]);
  const onSession = () => stripWindowStart({ tiles: all, visible, startTime: values.startTime, endTime: values.endTime });
  const [from, setFrom] = useState(onSession);
  // The window holds 8 tiles on a wide screen and 4 on a narrow one (a tile stays 44 px wide): the width known after the first paint opens it on the session again.
  useEffect(() => { setFrom(stripWindowStart({ tiles: all, visible, startTime: values.startTime, endTime: values.endTime })); }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pick, setPick] = useState('start');
  const first = Math.max(0, Math.min(from, all.length - visible));
  const startMinutes = values.startTime ? timeToMinutes(values.startTime) : null;
  const tiles = sessionTiles({
    tiles: all.slice(first, first + visible), startTime: values.startTime, endTime: values.endTime, occupiedSlots, turnoverMinutes: resource.turnoverMinutes, closeTime: resource.closeTime, pickingEnd: pick === 'end',
  });
  const onTileClick = (key) => {
    const m = timeToMinutes(key);
    if (pick === 'start' || startMinutes == null || m < startMinutes) {
      patch({ startTime: key, endTime: minutesToTime(m + TILE_MINUTES), offeredMinutes: 0 });
      setPick('end');
    } else {
      patch({ endTime: m === startMinutes ? minutesToTime(m + TILE_MINUTES) : key });
      setPick('start');
    }
  };
  return (
    <MiniPlanningStrip
      tiles={tiles}
      onTileClick={onTileClick}
      title={values.date ? displayDateLong(values.date) : ''}
      caption={pick === 'end' ? 'Cliquez l’heure de fin.' : 'Heure de début puis heure de fin à cliquer.'}
      prevLabel="Plus tôt"
      nextLabel="Plus tard"
      onPrev={() => setFrom(Math.max(0, first - Math.floor(visible / 2)))}
      onNext={() => setFrom(Math.min(all.length - visible, first + Math.floor(visible / 2)))}
      prevDisabled={first === 0}
      nextDisabled={first + visible >= all.length}
      onRecenter={() => setFrom(onSession())}
      recenterDisabled={!values.startTime}
      isLocked={!editable}
    />
  );
}

export function SeanceCard({ form, resource, editable }) {
  const {
    values, patch, occupiedSlots, properties, minimumDurationMinutes, isChronological, meetsMinimumDuration, slotAvailable, preview,
  } = form;
  const closeMinutes = timeToMinutes(resource.closeTime);
  // The stored slot is always shown and offered as stored, whatever today's hours or minimum say (the stay picker's rule): its two times join the choices and are never greyed.
  const { baselineValues, ownId } = form;
  const storedDay = Boolean(ownId) && String(values.date) === String(baselineValues.date);
  const storedStart = storedDay ? baselineValues.startTime : '';
  const storedEnd = storedDay ? baselineValues.endTime : '';
  const choices = useMemo(() => {
    const times = timeChoices(resource.openTime, resource.closeTime);
    return [...new Set([...times, storedStart, storedEnd].filter(Boolean))].sort((a, b) => timeToMinutes(a) - timeToMinutes(b));
  }, [resource.openTime, resource.closeTime, storedStart, storedEnd]);
  const endChoices = values.startTime ? choices.filter((time) => timeToMinutes(time) >= timeToMinutes(values.startTime)) : [];

  const startDisabled = (time) => {
    const m = timeToMinutes(time);
    if (values.endTime && m >= timeToMinutes(values.endTime)) return true;
    if (time === storedStart) return false;
    if (values.endTime) return !isSlotAvailable(time, values.endTime, occupiedSlots);
    if (m + minimumDurationMinutes > closeMinutes) return true;
    return !isSlotAvailable(time, minutesToTime(Math.min(closeMinutes, m + minimumDurationMinutes)), occupiedSlots);
  };
  const endDisabled = (time) => {
    const m = timeToMinutes(time);
    if (values.startTime && m <= timeToMinutes(values.startTime)) return true;
    if (time === storedEnd) return false;
    if (values.startTime) {
      if (m - timeToMinutes(values.startTime) < minimumDurationMinutes) return true;
      return !isSlotAvailable(values.startTime, time, occupiedSlots);
    }
    return occupiedSlots.some((o) => m > timeToMinutes(o.startTime) && m < timeToMinutes(o.endTime) + (o.turnover || 0));
  };
  const showRefusal = Boolean(form.draft && preview.refusal && !preview.pending);
  const complete = values.startTime && values.endTime;

  // Loop dec3 hourly-gift-7 — a billed or absent session reads as plain facts, as the stay fiche's locked cards do.
  if (!editable) {
    const property = properties.find((p) => String(p.id) === String(values.propertyId));
    const facts = [
      { label: 'Ressource', value: resource.name },
      { label: 'Date', value: values.date ? displayDateLong(values.date) : '' },
      { label: 'Logement', value: property ? property.name : '' },
      { label: 'Horaires', value: complete ? `${values.startTime} → ${values.endTime}` : '' },
    ].filter((fact) => fact.value);
    return (
      <FicheSectionCard title="Séance" data-testid="card-seance">
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
          {facts.map((fact) => (
            <Box key={fact.label} sx={{ minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary" component="dt" sx={{ display: 'block' }}>{fact.label}</Typography>
              <Typography component="dd" sx={{ m: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>{fact.value}</Typography>
            </Box>
          ))}
        </Box>
      </FicheSectionCard>
    );
  }

  return (
    <FicheSectionCard title="Séance" data-testid="card-seance">
      <Stack spacing={2}>
        <TextField label="Ressource" value={resource.name} disabled fullWidth />
        <SeanceStrip form={form} resource={resource} editable={editable} />
        <Box sx={FIELD_ROW_SX}>
          <DateField
            label="Date"
            value={values.date}
            onChange={(e) => patch({ date: e.target.value, startTime: '', endTime: '' })}
            disabled={!editable}
            fullWidth
          />
          <FormControl fullWidth disabled={!editable}>
            <InputLabel id="session-property-label">Logement (optionnel)</InputLabel>
            <Select
              labelId="session-property-label"
              label="Logement (optionnel)"
              value={values.propertyId}
              onChange={(e) => patch({ propertyId: e.target.value })}
            >
              <MenuItem value="">— Aucun —</MenuItem>
              {properties.map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.name}</MenuItem>)}
            </Select>
          </FormControl>
        </Box>
        <Box sx={FIELD_ROW_SX}>
          <FormControl fullWidth disabled={!editable} error={Boolean(complete) && !slotAvailable}>
            <InputLabel id="session-start-label">Heure de début</InputLabel>
            <Select
              labelId="session-start-label"
              label="Heure de début"
              value={values.startTime}
              onChange={(e) => {
                const next = e.target.value;
                patch({
                  startTime: next,
                  offeredMinutes: 0,
                  ...(values.endTime && next && timeToMinutes(values.endTime) <= timeToMinutes(next) ? { endTime: '' } : {}),
                });
              }}
            >
              <MenuItem value=""><em>Choisir</em></MenuItem>
              {choices.map((time) => {
                const disabled = startDisabled(time);
                return <MenuItem key={`start-${time}`} value={time} disabled={disabled} sx={disabled ? { color: 'text.disabled' } : undefined}>{time}</MenuItem>;
              })}
            </Select>
          </FormControl>
          <FormControl fullWidth disabled={!values.startTime || !editable} error={Boolean(complete) && !slotAvailable}>
            <InputLabel id="session-end-label">Heure de fin</InputLabel>
            <Select
              labelId="session-end-label"
              label="Heure de fin"
              value={values.endTime}
              onChange={(e) => patch({ endTime: e.target.value })}
            >
              <MenuItem value=""><em>Choisir</em></MenuItem>
              {endChoices.map((time) => {
                const disabled = endDisabled(time);
                return <MenuItem key={`end-${time}`} value={time} disabled={disabled} sx={disabled ? { color: 'text.disabled' } : undefined}>{time}</MenuItem>;
              })}
            </Select>
          </FormControl>
        </Box>
        {showRefusal ? (
          <Typography variant="body2" color="error" role="alert">{preview.refusal}</Typography>
        ) : (
          <>
            {!slotAvailable && meetsMinimumDuration && (
              <Typography variant="body2" color="error">Chevauche une réservation ou une remise en état</Typography>
            )}
            {!meetsMinimumDuration && (
              <Typography variant="body2" color="error">Durée minimale {minimumDurationMinutes} min requise</Typography>
            )}
            {complete && !isChronological && (
              <Typography variant="body2" color="error">L'heure de fin doit être après l'heure de début.</Typography>
            )}
          </>
        )}
      </Stack>
    </FicheSectionCard>
  );
}

// specs/resources/outside-booking-client-record.md rules 5-8 — the « Client » card of a session is the stay's: the same chip, the same actions, the same badges
// (language, origin), « Hors séjour » in addition. A client picked without an e-mail is allowed and says so; the dialog asks for it and takes the focus on it.
export function ClientCard({
  form, fiche, editable, isNew, error = null, onClientChange = () => {},
}) {
  const { values, patch, settle, clients } = form;
  const { confirm } = useAppDialogs();
  const [searchOpen, setSearchOpen] = useState(false);
  const [clientDialog, setClientDialog] = useState(null);
  const [clientDraft, setClientDraft] = useState(EMPTY_CLIENT);
  const [focusEmail, setFocusEmail] = useState(false);
  // The full record of the client on the card: the picker lists only names, the badges and the missing e-mail are read from here.
  // Keyed by the client it was read for: the previous client's badges never show while the new record is fetched.
  const [fetched, setFetched] = useState({ id: null, data: null });
  const clientId = values.client ? values.client.id : null;
  const record = clientId && fetched.id === clientId ? fetched.data : null;
  const setRecord = (data) => setFetched({ id: clientId, data });
  useEffect(() => {
    if (!clientId) return undefined;
    let current = true;
    api.getClient(clientId).then((found) => { if (current) setFetched({ id: clientId, data: found || null }); }).catch(() => {});
    return () => { current = false; };
  }, [clientId]);
  const pending = values.pendingClient;
  const shown = values.client || (pending ? { firstName: pending.firstName, lastName: pending.lastName } : null);
  const terms = fiche ? fiche.terms : [];
  const known = pending || record;
  const emailMissing = Boolean(known) && !String(known.email || '').trim();
  const language = known ? known.emailLanguage : null;
  const origin = fiche && fiche.client ? fiche.client.originLabel : null;

  // Rule 8 — a client picked without an e-mail opens his dialog at once, on the e-mail field.
  const pick = (client) => {
    patch({ client: { id: client.id, firstName: client.firstName, lastName: client.lastName }, pendingClient: null });
    onClientChange();
    setSearchOpen(false);
    api.getClient(client.id).then((found) => {
      if (!found) return;
      setFetched({ id: client.id, data: found });
      if (!String(found.email || '').trim()) openClientDialog('edit', found, true);
    }).catch(() => {});
  };
  const openClientDialog = (mode, initial, focusEmail = false) => {
    setClientDraft({ ...EMPTY_CLIENT, ...initial });
    setFocusEmail(focusEmail);
    setClientDialog(mode);
  };
  const openCreate = () => openClientDialog('create', {});
  const openEdit = () => {
    if (values.client) {
      openClientDialog('edit', record || { id: values.client.id, firstName: values.client.firstName, lastName: values.client.lastName }, emailMissing);
      api.getClient(values.client.id).then((found) => { if (found) setClientDraft({ ...EMPTY_CLIENT, ...found }); }).catch(() => {});
    } else if (pending) {
      openClientDialog('edit', pending, emailMissing);
    }
  };
  const closeClientDialog = () => { setClientDialog(null); setClientDraft(EMPTY_CLIENT); };

  // The reservation fiche's rules (clients rule 13): nothing is written until the booking is — a client made on the fiche of a booking to create waits for the save.
  const submitClient = async (payload) => {
    if (clientDialog === 'edit' && values.client) {
      const updated = await api.updateClient(values.client.id, payload);
      const stored = updated && updated.id ? updated : payload;
      settle({ client: { id: values.client.id, firstName: stored.firstName, lastName: stored.lastName } });
      setRecord(stored);
      onClientChange();
      closeClientDialog();
      return;
    }
    if (clientDialog === 'edit') {
      patch({ pendingClient: payload });
      closeClientDialog();
      return;
    }
    const resolved = await resolveDuplicateClient(payload, { api, confirm });
    if (resolved.cancelled) return;
    if (resolved.existing) {
      pick(resolved.existing);
    } else if (isNew) {
      patch({ pendingClient: resolved.payload, client: null });
      onClientChange();
      setSearchOpen(false);
    } else {
      pick(await api.createClient(resolved.payload));
    }
    closeClientDialog();
  };
  return (
    <>
      <ClientSectionCard
        client={shown}
        clients={clients}
        clientId={values.client ? values.client.id : ''}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        onSearchInput={() => {}}
        onPick={pick}
        onEdit={openEdit}
        onCreate={openCreate}
        renderSearch={() => (
          <ClientPickerField
            options={clients}
            value={values.client}
            onChange={(next) => { if (next) pick(next); }}
            disabled={!editable}
            label="Rechercher un client"
          />
        )}
        badges={(
          <>
            {shown && language && <LanguageBadge lang={language} origin="fiche client — tous les e-mails partent dans cette langue" />}
            <OriginBadge label={origin} />
            <StatusBadge status="info" label="Hors séjour" />
            {shown && emailMissing && <StatusBadge status="warning" label="E-mail manquant" />}
          </>
        )}
        footer={(terms.length > 0 || error) ? (
          <Box sx={{ display: 'grid', gap: 1 }}>
            {error && <Alert severity="error" role="alert">{error}</Alert>}
            {terms.map((accepted) => (
              <Typography key={`${accepted.activity}-${accepted.version}`} variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
                {`${accepted.activityLabel} · version ${accepted.version} · ${when(accepted.acceptedAt)} · ${accepted.channelLabel}`}
              </Typography>
            ))}
          </Box>
        ) : null}
      />
      <ClientDialog
        open={Boolean(clientDialog)}
        mode={clientDialog || 'create'}
        form={clientDraft}
        setForm={setClientDraft}
        onClose={closeClientDialog}
        onSubmit={submitClient}
        emailRequired
        autoFocusEmail={clientDialog === 'edit' && focusEmail}
      />
    </>
  );
}

export function ParticipantsCard({ form, resource, editable }) {
  const { values, patch } = form;
  const note = resource.hasEquipment
    ? `${resource.equipmentIncluded != null ? `${resource.equipmentIncluded} ${countLabel(resource.equipmentLabel || '').toLowerCase()} compris ; au-delà, ` : ''}chaque ${(resource.equipmentLabel || 'équipement').toLowerCase()} en plus est compté dans le prix de la séance.`
    : null;
  return (
    <FicheSectionCard
      title="Participants"
      aside={<Typography variant="body2" color="text.secondary">{`Capacité : ${resource.capacity} personne${resource.capacity > 1 ? 's' : ''}`}</Typography>}
      data-testid="card-participants"
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
        <QuantityField
          label="Personnes"
          value={values.people}
          min={1}
          max={resource.capacity}
          onCommit={(next) => patch({ people: next })}
          disabled={!editable}
        />
      </Box>
      {note && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{note}</Typography>}
    </FicheSectionCard>
  );
}

export function NotesCard({ form }) {
  const { values, patch } = form;
  return (
    <FicheSectionCard title="Notes" data-testid="card-notes">
      <TextField label="Notes" value={values.notes} onChange={(e) => patch({ notes: e.target.value })} fullWidth multiline minRows={3} />
    </FicheSectionCard>
  );
}

export function SavedWarning({ warning, formatAmount }) {
  if (!warning) return null;
  return (
    <Alert severity="warning" role="status" sx={{ mb: 2 }}>
      Enregistré à {formatAmount(warning.stored)} — l'aperçu affichait {formatAmount(warning.displayed)}.
    </Alert>
  );
}

