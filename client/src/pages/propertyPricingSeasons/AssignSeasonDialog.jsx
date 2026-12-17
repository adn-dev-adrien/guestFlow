/**
 * AssignSeasonDialog — assign a season to a date range picked on the calendar.
 * Presentational: the draft values and handlers come from PropertyPricingSeasonsPage.
 *
 * Props: the dialog state and its handlers, as named in the destructuring below.
 */

import FormDialog from '../../components/FormDialog';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { frFR } from '@mui/x-date-pickers/locales';
import {
  Box, Alert, FormControl, FormLabel, RadioGroup, FormControlLabel, Radio, InputLabel, Select, MenuItem, TextField,
} from '@mui/material';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { isoToDayjs, dayjsToIso } from './seasonsPageParts';

export default function AssignSeasonDialog({
  assignDialogOpen, setAssignDialogOpen, handleAssignSubmit, assignForm, assignError, setAssignForm,
  seasons,
}) {
  return (
    <FormDialog
      open={assignDialogOpen}
      onClose={() => setAssignDialogOpen(false)}
      title="Affecter une période à une saison"
      maxWidth="sm"
      submitLabel="Appliquer"
      onSubmit={handleAssignSubmit}
      submitDisabled={
        !assignForm.startDate || !assignForm.endDate
        || assignForm.startDate > assignForm.endDate
        || (assignForm.targetMode === 'existing' && !assignForm.targetRuleId)
        || (assignForm.targetMode === 'new' && !assignForm.newLabel)
      }
    >
      <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale="fr" localeText={frFR.components.MuiLocalizationProvider.defaultProps.localeText}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {assignError && <Alert severity="error">{assignError}</Alert>}
          <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
            <DatePicker
              label="Début"
              value={isoToDayjs(assignForm.startDate)}
              onChange={(value) => setAssignForm((prev) => ({ ...prev, startDate: dayjsToIso(value) }))}
              format="DD/MM/YYYY"
              slotProps={{ textField: { fullWidth: true } }}
            />
            <DatePicker
              label="Fin"
              value={isoToDayjs(assignForm.endDate)}
              onChange={(value) => setAssignForm((prev) => ({ ...prev, endDate: dayjsToIso(value) }))}
              format="DD/MM/YYYY"
              slotProps={{ textField: { fullWidth: true } }}
            />
          </Box>

          <FormControl>
            <FormLabel sx={{ fontSize: '0.85rem', mb: 0.5 }}>Rattacher à</FormLabel>
            <RadioGroup
              row
              value={assignForm.targetMode}
              onChange={(e) => setAssignForm((prev) => ({ ...prev, targetMode: e.target.value }))}
            >
              <FormControlLabel value="existing" control={<Radio size="small" />} label="Une saison existante" />
              <FormControlLabel value="new" control={<Radio size="small" />} label="Une nouvelle saison" />
            </RadioGroup>
          </FormControl>

          {assignForm.targetMode === 'existing' ? (
            <FormControl fullWidth>
              <InputLabel>Saison</InputLabel>
              <Select
                value={assignForm.targetRuleId}
                label="Saison"
                onChange={(e) => setAssignForm((prev) => ({ ...prev, targetRuleId: e.target.value }))}
              >
                {seasons.map((s) => (
                  <MenuItem key={s.id} value={s.id}>{s.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
          ) : (
            <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
              <TextField label="Nom de la saison" value={assignForm.newLabel} onChange={(e) => setAssignForm((prev) => ({ ...prev, newLabel: e.target.value }))} fullWidth />
              <TextField label="Couleur" type="color" value={assignForm.newColor} onChange={(e) => setAssignForm((prev) => ({ ...prev, newColor: e.target.value }))} sx={{ width: 120 }} />
              <TextField label="Tarif base (1 nuit)" type="number" value={assignForm.newPrice} onChange={(e) => setAssignForm((prev) => ({ ...prev, newPrice: Number(e.target.value || 0) }))} sx={{ width: { xs: '100%', sm: 160 } }} slotProps={{ htmlInput: { min: 0, step: 1, inputMode: 'decimal' } }} />
            </Box>
          )}

          <TextField
            label="Nuits minimum sur cette période"
            type="number"
            value={assignForm.minNights}
            onChange={(e) => setAssignForm((prev) => ({ ...prev, minNights: Number(e.target.value || 1) }))}
            fullWidth
            slotProps={{ htmlInput: { min: 1 } }}
          />

          <Alert severity="info">
            La ou les saisons couvrant cette période seront découpées autour d'elle ; une saison entièrement recouverte sera supprimée. Le tarif du reste de la saison n'est pas modifié.
          </Alert>
        </Box>
      </LocalizationProvider>
    </FormDialog>
  );
}
