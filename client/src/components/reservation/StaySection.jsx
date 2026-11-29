import React from 'react';
import {
  Box, Card, CardContent, Typography, Stack, FormControl, InputLabel, Select,
  MenuItem, TextField, FormHelperText, Alert
} from '@mui/material';
import MiniPlanningStrip from '../MiniPlanningStrip';
import DateField from '../DateField';
import { TIME_OPTIONS } from '../../constants/timeOptions';
import { useReservationForm } from './ReservationFormContext';

/**
 * Séjour card: property select + mini planning strip + dates + check-in/out times + conflict/min-nights hints.
 * Reads everything from the reservation form context — no props.
 */
export default function StaySection() {
  const {
    formSectionCardSx, lockedSectionSx, formSectionContentSx,
    form, updateForm, isDevisMode,
    properties, selectedProp, handleReservationPropertyChange,
    miniCalendarStart, setMiniCalendarStart, miniVisibleDays, reservations,
    editingReservationId, handleMiniDateClick, centerMiniCalendarOnRange, isReservationLocked, formReadOnly,
    arrivalMin, arrivalMax, departureMin, departureMax, handleManualDateInputChange,
    datesUnavailableForProperty, datesUnavailableMessage, stayDatesHint, minNightsState, minNightsWarning,
    stayComposed = false, stayPropertyLabel = null,
    stayRuleNotes = [], liveTimeConflictState, liveTimeConflictMessage, defaultCheckInTime, defaultCheckOutTime,
  } = useReservationForm();

  return (
    <Card variant="outlined" sx={{ ...formSectionCardSx, ...lockedSectionSx }}>
      <CardContent sx={formSectionContentSx}>
        <Typography variant="sectionHeader" sx={{ mb: 2 }}>Séjour</Typography>
        <Stack spacing={2}>
          {/* Logement + Numéro de réservation share one row on md+ (specs/emails/email-client-language-and-fiche-polish.md
              §3 rule 8); they stack on xs. Devis have no reservation number → Logement stays full-width. */}
          {/* minmax(0, …) + minWidth 0: a long property name ellipsises instead of widening the page
              (specs/design-system/review-2026-10-18-reservations.md rule 7). */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: isDevisMode ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
            {stayComposed ? (
              // specs/reservations/domain-privatization.md rule 23 — a composed stay has no single logement: the server names it.
              <TextField
                label="Logement"
                value={stayPropertyLabel || 'Domaine entier'}
                fullWidth
                disabled
                sx={{ minWidth: 0 }}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            ) : (
              <FormControl fullWidth disabled={formReadOnly} sx={{ minWidth: 0 }}>
                <InputLabel id="stay-property-label">Logement</InputLabel>
                <Select
                  labelId="stay-property-label"
                  value={selectedProp}
                  label="Logement"
                  onChange={(e) => handleReservationPropertyChange(e.target.value)}
                >
                  {properties.map(p => <MenuItem key={p.id} value={p.id}>{p.label || p.name}</MenuItem>)}
                </Select>
              </FormControl>
            )}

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
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 64 } }}
                helperText={form.reservationNumber
                  ? 'Modifiable'
                  : 'Attribué automatiquement à l\'enregistrement'}
              />
            )}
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
                type="date"
                value={form.startDate || ''}
                onChange={(e) => handleManualDateInputChange({ startDate: e.target.value })}
                error={datesUnavailableForProperty || minNightsState.breached}
                fullWidth
                slotProps={{
                  htmlInput: { min: arrivalMin, max: arrivalMax || undefined },
                  inputLabel: { shrink: true }
                }} />
            </Box>
            <Box>
              <DateField
                label="Date de départ"
                type="date"
                value={form.endDate || ''}
                onChange={(e) => handleManualDateInputChange({ endDate: e.target.value })}
                error={Boolean(stayDatesHint) || datesUnavailableForProperty || minNightsState.breached}
                fullWidth
                slotProps={{
                  htmlInput: { min: departureMin || undefined, max: departureMax || undefined },
                  inputLabel: { shrink: true }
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
      </CardContent>
    </Card>
  );
}
