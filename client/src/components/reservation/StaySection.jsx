import React, { useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, FormControl, InputLabel, Select,
  MenuItem, TextField, FormHelperText, Alert
} from '@mui/material';
import MiniPlanningStrip from '../MiniPlanningStrip';
import DateField from '../DateField';
import { TIME_OPTIONS } from '../../constants/timeOptions';
import Slot from '../../plugins/sdk/Slot';
import { useReservationForm } from './ReservationFormContext';
import FoldToggle from '../FoldToggle';
import FactList from './FactList';
import { formatPlatformLabel } from '../../constants/platforms';
import { displayDate } from '../../utils/formatters';

/**
 * Séjour card: property select + mini planning strip + dates + check-in/out times + conflict/min-nights hints.
 * Reads everything from the reservation form context — no props.
 *
 * « Logement » lists the properties, then what plugins contribute to the slot `reservation.propertyChoices` (« Plusieurs logements »,
 * « Privatisation du domaine » — multi-property-stays rule 1; the page hands them over as `propertyChoices`): `{ key, pluginId, mode, label }`,
 * held as `<pluginId>:<mode>`. Under the dates, the
 * server's reason for the departure it proposed (rule 24).
 *
 * specs/reservations/reservation-fiche-declutter.md rules 19, 24 — a stored reservation opens in reading mode (the facts, « Modifier » to open the
 * fields). A message the fields carry (dates taken, time conflict, minimum nights, platform note) opens the card and keeps it open while it stands;
 * a locked, cancelled or read-only fiche has no « Modifier ». « Plateforme » is the last field (absent on a composed stay and on a quote);
 * it stays live on a locked stay.
 */
export default function StaySection() {
  const {
    formSectionCardSx, lockedSectionSx, formSectionContentSx,
    form, updateForm, isDevisMode,
    properties, selectedProp, handleReservationPropertyChange,
    miniCalendarStart, setMiniCalendarStart, miniVisibleDays, reservations,
    editingReservationId, handleMiniDateClick, centerMiniCalendarOnRange, isReservationLocked, formReadOnly,
    arrivalMin, departureMin, departureMax, handleManualDateInputChange, endArrivalEdit,
    datesUnavailableForProperty, datesUnavailableMessage, stayDatesHint, minNightsState, minNightsWarning,
    stayComposed = false, stayPropertyLabel = null, stayCompositionValue = null, chooseStayComposition, departureNote = null, propertyChoices: compositionChoices = [],
    stayRuleNotes = [], liveTimeConflictState, liveTimeConflictMessage, defaultCheckInTime, defaultCheckOutTime,
    reservationId, quantityNights, platformOptions = [],
  } = useReservationForm();
  const [open, setOpen] = useState(false);
  const stored = Boolean(reservationId) && !isDevisMode;
  const hasMessage = Boolean(stayDatesHint || liveTimeConflictMessage || datesUnavailableForProperty || minNightsState.breached || stayRuleNotes.length > 0);
  // A message that opened the card leaves it open once answered: the fields never fold under the operator's typing.
  useEffect(() => { if (hasMessage) setOpen(true); }, [hasMessage]);
  const canEdit = !isReservationLocked && !formReadOnly;
  const reading = stored && !open && !hasMessage;
  const showPlatform = !stayComposed && !isDevisMode && platformOptions.length > 0;
  // A locked stay keeps its platform editable (specs/sas/mid-stay-extras-on-locked-fiche.md): the select then stands apart from the locked facts.
  const platformLive = showPlatform && Boolean(reservationId) && isReservationLocked && !formReadOnly;
  const platformSelect = showPlatform && (
    <FormControl fullWidth disabled={formReadOnly} sx={{ minWidth: 0 }}>
      <InputLabel id="reservation-platform-label">Plateforme</InputLabel>
      <Select labelId="reservation-platform-label" value={form.platform} label="Plateforme" onChange={(e) => updateForm({ platform: e.target.value })}>
        {platformOptions.map((p) => <MenuItem key={p} value={p}>{formatPlatformLabel(p)}</MenuItem>)}
      </Select>
    </FormControl>
  );
  const choiceValueOf = (choice) => `${choice.pluginId}:${choice.mode}`;
  const selectValue = stayComposed ? (stayCompositionValue || 'composed') : selectedProp;
  const onPropertyChoice = (value) => {
    const choice = compositionChoices.find((c) => choiceValueOf(c) === value);
    if (choice) chooseStayComposition(choice.pluginId, choice.mode);
    else handleReservationPropertyChange(value);
  };
  const departureNoteText = departureNote
    ? `Départ posé à ${departureNote.minNights} nuit${departureNote.minNights > 1 ? 's' : ''} : minimum${departureNote.propertyName ? ` ${departureNote.propertyName}` : ''}${departureNote.seasonLabel ? ` en ${departureNote.seasonLabel}` : ''}.`
    : null;

  return (
    <Card variant="outlined" sx={{ ...formSectionCardSx, ...(platformLive ? null : lockedSectionSx) }}>
      <CardContent sx={formSectionContentSx}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 2 }}>
          <Typography variant="sectionHeader">Séjour</Typography>
          {stored && canEdit && !hasMessage && <FoldToggle expanded={open} onToggle={() => setOpen((v) => !v)}>{open ? 'Replier' : 'Modifier'}</FoldToggle>}
        </Box>
        <Box sx={platformLive ? lockedSectionSx : undefined}>
        {reading ? (
          <Stack spacing={2}>
            <FactList facts={[
              { label: 'Logement', value: stayComposed ? (stayPropertyLabel || 'Domaine entier') : (properties.find((p) => Number(p.id) === Number(selectedProp))?.label || properties.find((p) => Number(p.id) === Number(selectedProp))?.name) },
              { label: 'Numéro de réservation', value: form.reservationNumber },
              { label: 'Séjour', value: form.startDate && form.endDate ? `${displayDate(form.startDate)} → ${displayDate(form.endDate)}${quantityNights ? ` · ${quantityNights} nuit${quantityNights > 1 ? 's' : ''}` : ''}` : '' },
              { label: 'Horaires', value: `Arrivée ${form.checkInTime} · Départ ${form.checkOutTime}` },
              { label: 'Plateforme', value: showPlatform && !platformLive ? formatPlatformLabel(form.platform) : '' },
            ]} />
            {editingReservationId && <Slot name="reservation.arrivalLine" reservationId={editingReservationId} />}
          </Stack>
        ) : (
        <Stack spacing={2}>
          {/* Logement + Numéro de réservation share one row on md+ (specs/emails/email-client-language-and-fiche-polish.md
              §3 rule 8); they stack on xs. Devis have no reservation number → Logement stays full-width. */}
          {/* minmax(0, …) + minWidth 0: a long property name ellipsises instead of widening the page
              (specs/design-system/review-2026-10-18-reservations.md rule 7). */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: isDevisMode ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
            <FormControl fullWidth disabled={formReadOnly} sx={{ minWidth: 0 }}>
              <InputLabel id="stay-property-label">Logement</InputLabel>
              <Select
                labelId="stay-property-label"
                value={selectValue}
                label="Logement"
                onChange={(e) => onPropertyChoice(e.target.value)}
              >
                {properties.map((p, index) => (
                  <MenuItem key={p.id} value={p.id} divider={compositionChoices.length > 0 && index === properties.length - 1}>{p.label || p.name}</MenuItem>
                ))}
                {compositionChoices.map((choice) => <MenuItem key={choiceValueOf(choice)} value={choiceValueOf(choice)}>{choice.label}</MenuItem>)}
                {/* A composed fiche whose composition is not on offer (its plugin is off) still names its stay: the server's label. */}
                {stayComposed && !compositionChoices.some((choice) => choiceValueOf(choice) === selectValue) && (
                  <MenuItem value={selectValue} sx={{ display: 'none' }}>{stayPropertyLabel || 'Domaine entier'}</MenuItem>
                )}
              </Select>
            </FormControl>

            {/* Reservation number (specs/reservations/reservation-number-and-search.md): generated server-side on first
                save, editable/overridable. Hidden for devis (they carry devisNumber instead). Once set it
                may be a platform's own number (an intake writes it), so the hint no longer says
                « généré » (amended 2026-10-18). */}
            {!isDevisMode && (
              <TextField
                label="Numéro de réservation"
                value={form.reservationNumber || ''}
                onChange={(e) => updateForm({ reservationNumber: e.target.value })}
                disabled={isReservationLocked}
                fullWidth
                slotProps={{ htmlInput: { maxLength: 64 } }}
                helperText={form.reservationNumber
                  ? 'Modifiable'
                  : 'Attribué automatiquement à l\'enregistrement'}
              />
            )}

            {!platformLive && platformSelect}
          </Box>

          <MiniPlanningStrip
            miniCalendarStart={miniCalendarStart}
            setMiniCalendarStart={setMiniCalendarStart}
            miniVisibleDays={miniVisibleDays}
            reservations={reservations}
            selectedPropertyId={selectedProp}
            currentReservation={form}
            currentReservationId={editingReservationId}
            onDateClick={handleMiniDateClick}
            onRecenter={() => centerMiniCalendarOnRange(form.startDate, form.endDate)}
            isLocked={isReservationLocked || formReadOnly}
          />

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
            <Box>
              <DateField
                label="Date d'arrivée"
                value={form.startDate || ''}
                onChange={(e) => handleManualDateInputChange({ startDate: e.target.value })}
                onBlur={endArrivalEdit}
                error={datesUnavailableForProperty || minNightsState.breached}
                fullWidth
                slotProps={{
                  // No max: an arrival past the departure carries the stay along (multi-property-stays rule 35).
                  htmlInput: { min: arrivalMin }
                }} />
            </Box>
            <Box>
              <DateField
                label="Date de départ"
                value={form.endDate || ''}
                onChange={(e) => handleManualDateInputChange({ endDate: e.target.value })}
                error={Boolean(stayDatesHint) || datesUnavailableForProperty || minNightsState.breached}
                fullWidth
                helperText={departureNoteText || undefined}
                slotProps={{
                  htmlInput: { min: departureMin || undefined, max: departureMax || undefined },
                  // Informational: it keeps its neutral colour when the field is in error.
                  formHelperText: { 'data-testid': 'departure-note', sx: { '&.Mui-error': { color: 'text.secondary' } } },
                }} />
            </Box>
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
            <Box>
              <FormControl fullWidth disabled={formReadOnly} error={Boolean(liveTimeConflictState.arrivalMessage)}>
                <InputLabel id="stay-check-in-time-label">{`Heure d'arrivée (défaut ${defaultCheckInTime})`}</InputLabel>
                <Select
                  labelId="stay-check-in-time-label"
                  value={form.checkInTime}
                  label={`Heure d'arrivée (défaut ${defaultCheckInTime})`}
                  onChange={(e) => updateForm({ checkInTime: e.target.value })}
                >
                  {TIME_OPTIONS.map(t => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                </Select>
              </FormControl>
            </Box>
            <Box>
              <FormControl fullWidth disabled={formReadOnly} error={Boolean(liveTimeConflictState.departureMessage)}>
                <InputLabel id="stay-check-out-time-label">{`Heure de départ (défaut ${defaultCheckOutTime})`}</InputLabel>
                <Select
                  labelId="stay-check-out-time-label"
                  value={form.checkOutTime}
                  label={`Heure de départ (défaut ${defaultCheckOutTime})`}
                  onChange={(e) => updateForm({ checkOutTime: e.target.value })}
                >
                  {TIME_OPTIONS.map(t => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                </Select>
              </FormControl>
            </Box>
          </Box>

          {/* specs/guest-app/guest-app-arrival-signal.md rule 15 — what a plugin says of the arrival, under the arrival hour (« Arrivé à 16 h 42 (signalé par le client) »). */}
          {editingReservationId && <Slot name="reservation.arrivalLine" reservationId={editingReservationId} />}

          {/* specs/reservations/platform-stays-always-saveable.md rules 5, 6 — what the platform's stay breaks, worded by the server: it informs, never asks. */}
          {stayRuleNotes.length > 0 && (
            <Stack spacing={1}>
              {stayRuleNotes.map((note) => (
                <Alert key={note} severity="info" sx={{ width: '100%' }}>{note}</Alert>
              ))}
            </Stack>
          )}

          {(stayDatesHint || liveTimeConflictMessage || datesUnavailableForProperty || minNightsState.breached) && (
            <Stack spacing={0.5}>
              {stayDatesHint && (
                <Typography variant="body2" color="error">
                  {stayDatesHint}
                </Typography>
              )}

              {liveTimeConflictMessage && (
                <FormHelperText error>
                  {liveTimeConflictMessage}
                </FormHelperText>
              )}

              {datesUnavailableForProperty && (
                <Typography variant="body2" color="error">
                  {datesUnavailableMessage}
                </Typography>
              )}

              {minNightsState.breached && (
                <Typography variant="body2" color="error">
                  {minNightsWarning}
                </Typography>
              )}
            </Stack>
          )}
        </Stack>
        )}
        </Box>
        {platformLive && <Box sx={{ mt: 2 }}>{platformSelect}</Box>}
      </CardContent>
    </Card>
  );
}
