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
  ClientPickerField, ClientSectionCard, DateField, FicheSectionCard, FormDialog, MiniPlanningStrip, QuantityField, StatusBadge, displayDateLong,
} from '../sdk';
import { countLabel } from './equipmentWords';
import {
  TILE_MINUTES, dayTiles, isSlotAvailable, minutesToTime, stripWindowStart, timeChoices, timeToMinutes,
} from './sessionSlots';

const FIELD_ROW_SX = { display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2 };
const when = (at) => {
  const date = new Date(String(at).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(at) : date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
};

function SeanceStrip({ form, resource, editable }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const visible = narrow ? 5 : 8;
  const { values, patch, occupiedSlots } = form;
  const all = useMemo(() => dayTiles(resource.openTime, resource.closeTime), [resource.openTime, resource.closeTime]);
  const onSession = () => stripWindowStart({ tiles: all, visible, startTime: values.startTime, endTime: values.endTime });
  const [from, setFrom] = useState(onSession);
  // The window holds 8 tiles on a wide screen and 5 on a narrow one: the width known after the first paint opens it on the session again.
  useEffect(() => { setFrom(stripWindowStart({ tiles: all, visible, startTime: values.startTime, endTime: values.endTime })); }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pick, setPick] = useState('start');
  const first = Math.max(0, Math.min(from, all.length - visible));
  const startMinutes = values.startTime ? timeToMinutes(values.startTime) : null;
  const endMinutes = values.endTime ? timeToMinutes(values.endTime) : null;
  const tiles = all.slice(first, first + visible).map((tile) => {
    const m = timeToMinutes(tile.key);
    const inRange = startMinutes != null && endMinutes != null && m >= startMinutes && m < endMinutes;
    const busy = !inRange && !isSlotAvailable(tile.key, minutesToTime(m + TILE_MINUTES), occupiedSlots);
    return {
      ...tile,
      inRange,
      isStart: startMinutes != null && m === startMinutes,
      isEnd: endMinutes != null && m + TILE_MINUTES === endMinutes,
      busy,
      busyLabel: busy ? 'déjà réservé' : undefined,
    };
  });
  const onTileClick = (key) => {
    const m = timeToMinutes(key);
    if (pick === 'start' || startMinutes == null || m < startMinutes) {
      patch({ startTime: key, endTime: minutesToTime(m + TILE_MINUTES), offeredMinutes: 0 });
      setPick('end');
    } else {
      patch({ endTime: minutesToTime(m + TILE_MINUTES) });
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
  const choices = useMemo(() => timeChoices(resource.openTime, resource.closeTime), [resource.openTime, resource.closeTime]);
  const endChoices = values.startTime ? choices.filter((time) => timeToMinutes(time) >= timeToMinutes(values.startTime)) : [];

  const startDisabled = (time) => {
    const m = timeToMinutes(time);
    if (values.endTime && m >= timeToMinutes(values.endTime)) return true;
    if (values.endTime) return !isSlotAvailable(time, values.endTime, occupiedSlots);
    if (m + minimumDurationMinutes > closeMinutes) return true;
    return !isSlotAvailable(time, minutesToTime(Math.min(closeMinutes, m + minimumDurationMinutes)), occupiedSlots);
  };
  const endDisabled = (time) => {
    const m = timeToMinutes(time);
    if (values.startTime) {
      if (m <= timeToMinutes(values.startTime) || m - timeToMinutes(values.startTime) < minimumDurationMinutes) return true;
      return !isSlotAvailable(values.startTime, time, occupiedSlots);
    }
    return occupiedSlots.some((o) => m > timeToMinutes(o.startTime) && m < timeToMinutes(o.endTime) + (o.turnover || 0));
  };
  const showRefusal = Boolean(form.draft && preview.refusal && !preview.pending);
  const complete = values.startTime && values.endTime;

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

export function ClientCard({ form, fiche, editable, onEditRegistered }) {
  const { values, patch, clients } = form;
  const [searchOpen, setSearchOpen] = useState(false);
  const [dialog, setDialog] = useState(null);
  const visitorName = values.clientName.trim();
  const shown = values.client || (visitorName ? { firstName: visitorName, lastName: '' } : null);
  const terms = fiche ? fiche.terms : [];
  const openDialog = (mode) => setDialog({ mode, name: mode === 'edit' ? values.clientName : '', phone: mode === 'edit' ? values.clientPhone : '' });

  const pick = (client) => {
    patch({ client: { id: client.id, firstName: client.firstName, lastName: client.lastName }, clientName: '', clientPhone: '' });
    setSearchOpen(false);
  };
  const submitVisitor = () => {
    patch({ client: null, clientName: dialog.name.trim(), clientPhone: dialog.phone.trim() });
    setSearchOpen(false);
    setDialog(null);
  };
  const phone = values.client ? (fiche && fiche.client && fiche.client.phone) : values.clientPhone;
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
        onEdit={() => (values.client ? onEditRegistered(values.client.id) : openDialog('edit'))}
        onCreate={() => openDialog('create')}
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
            <StatusBadge status="info" label="Hors séjour" />
            {phone && <Typography variant="body2" color="text.secondary">{phone}</Typography>}
          </>
        )}
        footer={terms.length > 0 ? (
          <Box>
            {terms.map((accepted) => (
              <Typography key={`${accepted.activity}-${accepted.version}`} variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
                {`${accepted.activityLabel} · version ${accepted.version} · ${when(accepted.acceptedAt)} · ${accepted.channelLabel}`}
              </Typography>
            ))}
          </Box>
        ) : null}
      />
      <FormDialog
        open={Boolean(dialog)}
        onClose={() => setDialog(null)}
        title={dialog && dialog.mode === 'edit' ? 'Modifier le client' : 'Client sans fiche'}
        onSubmit={submitVisitor}
        submitDisabled={!dialog || !dialog.name.trim()}
        submitLabel="Valider"
      >
        {dialog && (
          <Stack spacing={2}>
            <TextField label="Nom du client *" value={dialog.name} onChange={(e) => setDialog({ ...dialog, name: e.target.value })} fullWidth autoFocus />
            <TextField label="Téléphone" value={dialog.phone} onChange={(e) => setDialog({ ...dialog, phone: e.target.value })} fullWidth />
          </Stack>
        )}
      </FormDialog>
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
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>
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

