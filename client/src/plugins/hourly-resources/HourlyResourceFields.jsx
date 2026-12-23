// The hourly block of the resource form (specs/plugins/plugins-phase-3c-hourly-resources.md rule 21), drawn
// under the base fields through the `resources.fields` slot, for a resource sold by the hour: the
// slots, the opening, the heat-up and the planning card with its evening switch. The prices left it for the « Prix » section
// (`HourlyPriceGrids`, specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 1).
import React from 'react';
import { TimeField, DurationField } from '../sdk';
import {
  Box, Typography, FormControlLabel, Switch, FormControl, InputLabel, Select, MenuItem,
  TextField, FormGroup, Checkbox,
} from '@mui/material';

const SLOT_DURATION_OPTIONS = [
  { value: 5, label: '5 min' },
  { value: 10, label: '10 min' },
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 heure' },
  { value: 120, label: '2 heures' },
];

const DAY_OPTIONS = [
  { value: 1, label: 'Lun' },
  { value: 2, label: 'Mar' },
  { value: 3, label: 'Mer' },
  { value: 4, label: 'Jeu' },
  { value: 5, label: 'Ven' },
  { value: 6, label: 'Sam' },
  { value: 0, label: 'Dim' },
];

export default function HourlyResourceFields({ draft, onChange, errors = {} }) {
  const openDays = Array.isArray(draft.openDays) ? draft.openDays : [0, 1, 2, 3, 4, 5, 6];
  const toggleDay = (dayNum) => onChange({
    openDays: openDays.includes(dayNum) ? openDays.filter((d) => d !== dayNum) : [...openDays, dayNum],
  });
  const minutes = (value) => Math.max(0, Number(value) || 0);
  // A duration typed out of bounds is not stored: its reason goes to `durationErrors`, which the form reads to block the save.
  const durationChange = (field) => (value, error) => {
    const { [field]: _dropped, ...others } = draft.durationErrors || {};
    onChange({
      ...(error ? {} : { [field]: field === 'ignitionLeadMinutes' ? value : (value ?? 0) }),
      durationErrors: error ? { ...others, [field]: error } : others,
    });
  };

  // Rule 23 — one « Durée minimale » while the shortest session and the step of the start times agree (a slotted resource) or the step does not exist
  // (not slotted): it writes both. A resource whose two differ (slot 30 / minimum 90) keeps its two fields, as nothing may change its sessions.
  const minimum = Number(draft.minimumUsageMinutes) || 60;
  const oneField = !draft.isComplex || (Number(draft.slotDuration) || 5) === minimum;
  const minimumLabel = oneField ? 'Durée minimale' : "Temps minimum d'utilisation";

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
      <FormControl fullWidth size="small">
        <InputLabel>{minimumLabel}</InputLabel>
        <Select
          value={minimum}
          label={minimumLabel}
          onChange={(e) => onChange(draft.isComplex && oneField
            ? { slotDuration: Number(e.target.value), minimumUsageMinutes: Number(e.target.value) }
            : { minimumUsageMinutes: Number(e.target.value) || 0 })}
        >
          {SLOT_DURATION_OPTIONS.map((o) => <MenuItem key={`min-${o.value}`} value={o.value}>{o.label}</MenuItem>)}
        </Select>
      </FormControl>
      <FormControlLabel
        control={<Switch checked={Boolean(draft.isComplex)} onChange={(e) => onChange({ isComplex: e.target.checked })} />}
        label={<Typography variant="body2" fontWeight={600}>Ressource à créneaux (bain nordique, salle…)</Typography>}
      />
      {draft.isComplex && (
        <Box sx={{ pl: 2, display: 'flex', flexDirection: 'column', gap: 2, borderLeft: '3px solid', borderColor: 'primary.light' }}>
          {!oneField && (
            <FormControl fullWidth size="small">
              <InputLabel>Pas des heures de début</InputLabel>
              <Select
                value={draft.slotDuration || 5}
                label="Pas des heures de début"
                onChange={(e) => onChange({ slotDuration: e.target.value })}
              >
                {SLOT_DURATION_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
              </Select>
            </FormControl>
          )}
          <Box sx={{ display: 'flex', gap: 2 }}>
            <TimeField
              label="Heure d'ouverture"
              size="small"
              value={draft.openTime || '08:00'}
              onChange={(e) => onChange({ openTime: e.target.value })}
              sx={{ flex: 1 }}
            />
            <TimeField
              label="Heure de fermeture"
              size="small"
              value={draft.closeTime || '22:00'}
              onChange={(e) => onChange({ closeTime: e.target.value })}
              sx={{ flex: 1 }}
            />
          </Box>
          <TextField
            label="Réservable jusqu'à (mois)"
            type="number"
            size="small"
            value={draft.bookingHorizonMonths ?? 3}
            onChange={(e) => onChange({ bookingHorizonMonths: e.target.value })}
            helperText="Jusqu'où le public peut réserver, à partir d'aujourd'hui (3 par défaut)"
            fullWidth
            slotProps={{ htmlInput: { min: 1, max: 24, step: 1 } }}
          />
          <TextField
            label="Temps de remise en état (min)"
            type="number"
            size="small"
            value={draft.turnoverMinutes || 0}
            onChange={(e) => onChange({ turnoverMinutes: minutes(e.target.value) })}
            helperText="Entre deux passages, quand la ressource est déjà prête"
            fullWidth
            slotProps={{ htmlInput: { min: 0, step: 5 } }}
          />
          {/* Thermal model (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.3 rule 11, resource-advised-ignition.md
              rules 7-8). Left at 0 the resource behaves exactly as before: only the opening window, the capacity and the turnover
              gate a slot. A typed value out of bounds is reported in `durationErrors`, which blocks the save. */}
          <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 2 }}>
            <DurationField
              label="Montée en chauffe"
              helperText="Minimum pour réserver à froid"
              value={draft.heatUpMinutes || 0}
              error={errors.heatUpMinutes}
              onChange={durationChange('heatUpMinutes')}
            />
            <DurationField
              label="Allumage conseillé"
              helperText="Heure du rappel « Allumer »"
              allowEmpty
              placeholderMinutes={draft.heatUpMinutes || 0}
              value={draft.ignitionLeadMinutes ?? null}
              error={errors.ignitionLeadMinutes}
              onChange={durationChange('ignitionLeadMinutes')}
            />
          </Box>
          <DurationField
            label="Reste chaude"
            helperText="Utilisable sans réchauffer après un passage"
            value={draft.heatRetentionMinutes || 0}
            error={errors.heatRetentionMinutes}
            onChange={durationChange('heatRetentionMinutes')}
          />
          <TextField
            label="Prévenance client (h)"
            type="number"
            size="small"
            value={draft.bookingNoticeHours || 0}
            onChange={(e) => onChange({ bookingNoticeHours: Number(e.target.value) || 0 })}
            helperText="Délai minimum pour réserver en ligne un créneau à froid"
            fullWidth
            slotProps={{ htmlInput: { min: 0, max: 48, step: 1 } }}
          />
          <Box>
            <Typography variant="caption" color="text.secondary" gutterBottom display="block">Jours d'ouverture</Typography>
            <FormGroup row>
              {DAY_OPTIONS.map((d) => (
                <FormControlLabel
                  key={d.value}
                  control={<Checkbox size="small" checked={openDays.includes(d.value)} onChange={() => toggleDay(d.value)} />}
                  label={<Typography variant="caption">{d.label}</Typography>}
                  sx={{ mr: 1 }}
                />
              ))}
            </FormGroup>
          </Box>

          {/* Hourly scheduling + time-banded grid (specs/resources/resource-hourly-scheduling.md §3.1): the
              planning card + the evening switch the price grids are banded by. */}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, borderTop: '1px dashed', borderColor: 'divider', pt: 1.5 }}>
            <FormControlLabel
              control={<Switch checked={Boolean(draft.showsPlanningCard)} onChange={(e) => onChange({ showsPlanningCard: e.target.checked })} />}
              label={<Typography variant="body2" fontWeight={600}>Planification par séances + tarif horaire (carte planning)</Typography>}
            />
            {draft.showsPlanningCard && (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <TimeField
                  label="Heure de bascule soir"
                  size="small"
                  value={draft.hourlyEveningStart || ''}
                  onChange={(e) => onChange({ hourlyEveningStart: e.target.value })}
                  sx={{ maxWidth: { sm: 240 } }}
                />
              </Box>
            )}
          </Box>
        </Box>
      )}
    </Box>
  );
}
