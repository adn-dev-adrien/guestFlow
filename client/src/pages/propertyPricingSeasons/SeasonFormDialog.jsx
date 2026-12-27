/**
 * SeasonFormDialog — create / edit a season: identity, date ranges, base price and the degressive night tiers.
 * Presentational: the draft values and handlers come from PropertyPricingSeasonsPage.
 *
 * Props: the dialog state, the season draft and its handlers, as named in the destructuring below.
 */

import FormDialog from '../../components/FormDialog';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { frFR } from '@mui/x-date-pickers/locales';
import {
  Box, Alert, TextField, Typography, Button, FormControl, InputLabel, Select, MenuItem, Chip, TableContainer, Table, TableHead, TableRow, TableCell, TableBody, InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import dayjs from 'dayjs';
import { formatCurrency } from '../../utils/formatters';
import { alpha } from '@mui/material/styles';
import { isoToDayjs, dayjsToIso, formatDecimalForInput, sanitizeDecimalInput, WEEKDAYS_FR } from './seasonsPageParts';

export default function SeasonFormDialog({
  seasonDialogOpen, handleCloseDialog, editingSeasonId, handleSaveSeason, seasonForm, localDateValidationError,
  seasonSaveError, handleSeasonFormField, addDateRange, updateDateRange, removeDateRange, basePriceInput,
  setBasePriceInput, handleBasePriceChange, setSeasonForm, ensureProgressiveDefaults, progressivePreview, handlePrefillWithConfirm,
  tierPriceInputs, setTierPriceInputs, updateTierByPrice, updateTierByPct,
}) {
  return (
    <FormDialog
      open={seasonDialogOpen}
      onClose={handleCloseDialog}
      title={editingSeasonId ? 'Modifier la saison' : 'Nouvelle saison'}
      maxWidth="md"
      onSubmit={handleSaveSeason}
      submitDisabled={!(seasonForm.dateRanges || []).some((range) => range.startDate && range.endDate) || !seasonForm.label || Boolean(localDateValidationError)}
    >
        <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale="fr" localeText={frFR.components.MuiLocalizationProvider.defaultProps.localeText}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {seasonSaveError && <Alert severity="error">{seasonSaveError}</Alert>}
          {localDateValidationError && <Alert severity="error">{localDateValidationError}</Alert>}
          <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
            <TextField label="Nom de la saison" value={seasonForm.label} onChange={(e) => handleSeasonFormField('label', e.target.value)} fullWidth />
            <TextField label="Couleur" type="color" value={seasonForm.color} onChange={(e) => handleSeasonFormField('color', e.target.value)} sx={{ width: 140 }} />
          </Box>

          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="subsectionHeader">Plages de dates</Typography>
              <Button size="small" startIcon={<AddIcon />} onClick={addDateRange}>Ajouter une plage</Button>
            </Box>
            {(seasonForm.dateRanges || []).map((range, index) => (
              <Box key={index} sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' }, alignItems: { sm: 'center' } }}>
                <DatePicker
                  label="Date début"
                  value={isoToDayjs(range.startDate)}
                  onChange={(value) => updateDateRange(index, 'startDate', dayjsToIso(value))}
                  referenceDate={isoToDayjs(range.startDate || range.endDate) || dayjs()}
                  format="DD/MM/YYYY"
                  slotProps={{ textField: { fullWidth: true } }}
                />
                <DatePicker
                  label="Date fin"
                  value={isoToDayjs(range.endDate)}
                  onChange={(value) => updateDateRange(index, 'endDate', dayjsToIso(value))}
                  referenceDate={isoToDayjs(range.endDate || range.startDate) || dayjs()}
                  format="DD/MM/YYYY"
                  slotProps={{ textField: { fullWidth: true } }}
                />
                <TextField
                  label="Min nuits"
                  type="number"
                  value={range.minNights ?? ''}
                  onChange={(e) => updateDateRange(index, 'minNights', e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={String(seasonForm.minNights || 1)}
                  sx={{ width: { xs: '100%', sm: 150 }, flexShrink: 0 }}
                  // The placeholder shows the season default while the title would rest inside the box.
                  slotProps={{ htmlInput: { min: 1 }, inputLabel: { shrink: true } }}
                />
                <Button color="error" disabled={(seasonForm.dateRanges || []).length === 1} onClick={() => removeDateRange(index)}>
                  Supprimer
                </Button>
              </Box>
            ))}
          </Box>

          <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
            <TextField
              label="Tarif base (1 nuit)"
              type="text"
              value={basePriceInput !== '' ? basePriceInput : formatDecimalForInput(seasonForm.pricePerNight)}
              onFocus={() => {
                setBasePriceInput((prev) => (prev !== '' ? prev : formatDecimalForInput(seasonForm.pricePerNight)));
              }}
              onChange={(e) => {
                const rawValue = sanitizeDecimalInput(e.target.value);
                setBasePriceInput(rawValue);
                handleBasePriceChange(rawValue);
              }}
              onBlur={() => {
                handleBasePriceChange(basePriceInput);
                setBasePriceInput('');
              }}
              fullWidth
              slotProps={{
                htmlInput: { inputMode: 'decimal' }
              }}
            />
            <FormControl fullWidth>
              <InputLabel>Type de tarification</InputLabel>
              <Select
                value={seasonForm.pricingMode}
                label="Type de tarification"
                onChange={(e) => {
                  const mode = e.target.value;
                  setSeasonForm((prev) => ({ ...prev, pricingMode: mode }));
                  if (mode === 'progressive') {
                    setTimeout(ensureProgressiveDefaults, 0);
                  }
                }}
              >
                <MenuItem value="fixed">Fixe</MenuItem>
                <MenuItem value="progressive">Dégressif</MenuItem>
              </Select>
            </FormControl>
            <TextField label="Min nuits" type="number" value={seasonForm.minNights} onChange={(e) => handleSeasonFormField('minNights', Number(e.target.value || 1))} fullWidth slotProps={{
              htmlInput: { min: 1 }
            }} />
            <TextField
              label="Max nuits"
              type="number"
              value={seasonForm.maxNights}
              onChange={(e) => handleSeasonFormField('maxNights', e.target.value === '' ? '' : Number(e.target.value))}
              placeholder="illimité"
              fullWidth
              helperText="Laisser vide = illimité"
              // The « illimité » placeholder is shown while the title would rest inside the box.
              slotProps={{ htmlInput: { min: 1 }, inputLabel: { shrink: true } }}
            />
          </Box>

          {/* Changeover day (specs/pricing/tariff-recipes.md §3.4): restrict the arrival and/or
              departure weekday for the season. « Aucun » = unrestricted (the default). */}
          <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
            <FormControl fullWidth>
              <InputLabel id="changeover-arrival-label">Jour d'arrivée imposé</InputLabel>
              <Select
                labelId="changeover-arrival-label"
                label="Jour d'arrivée imposé"
                value={seasonForm.changeoverArrival}
                onChange={(e) => handleSeasonFormField('changeoverArrival', e.target.value)}
              >
                <MenuItem value="">Aucun</MenuItem>
                {WEEKDAYS_FR.map((d) => <MenuItem key={d.value} value={d.value}>{d.label}</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl fullWidth>
              <InputLabel id="changeover-departure-label">Jour de départ imposé</InputLabel>
              <Select
                labelId="changeover-departure-label"
                label="Jour de départ imposé"
                value={seasonForm.changeoverDeparture}
                onChange={(e) => handleSeasonFormField('changeoverDeparture', e.target.value)}
              >
                <MenuItem value="">Aucun</MenuItem>
                {WEEKDAYS_FR.map((d) => <MenuItem key={d.value} value={d.value}>{d.label}</MenuItem>)}
              </Select>
            </FormControl>
          </Box>

          {seasonForm.pricingMode === 'progressive' && (
            <>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Chip label={`Tarif semaine équivalent: ${formatCurrency(Number(progressivePreview.weekPriceEquivalent || 0))}`} color="primary" variant="outlined" />
                <Button size="small" variant="outlined" onClick={handlePrefillWithConfirm}>
                  Pré-remplir modèle dégressif standard
                </Button>
              </Box>
              <TableContainer sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ width: '100%', tableLayout: 'auto' }}>
                  <TableHead>
                    <TableRow sx={{ bgcolor: 'grey.100' }}>
                      <TableCell sx={{ fontWeight: 600, minWidth: { xs: 40, sm: 50 } }}>Nuit</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600, minWidth: { xs: 100, sm: 130 } }}>Prix nuit €</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600, minWidth: { xs: 100, sm: 130 } }}>Réduction %</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600, minWidth: { xs: 100, sm: 130 } }}>Total cumulé €</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {progressivePreview.rows.map((t, idx) => {
                      return (
                        <TableRow 
                          key={`tier-${t.nightNumber}`}
                          sx={{ 
                            bgcolor: idx % 2 === 0 ? 'grey.50' : 'background.paper',
                            '&:hover': { bgcolor: 'action.hover' }
                          }}
                        >
                          <TableCell sx={{ fontWeight: 500, py: { xs: 0.75, sm: 1 } }}>{t.nightNumber}</TableCell>
                          <TableCell align="right" sx={{ py: { xs: 0.75, sm: 1 } }}>
                            <TextField
                              size="small"
                              type="text"
                              value={tierPriceInputs[t.nightNumber] ?? formatDecimalForInput(t.extraNightPrice)}
                              onFocus={() => {
                                setTierPriceInputs((prev) => ({
                                  ...prev,
                                  [t.nightNumber]: prev[t.nightNumber] ?? formatDecimalForInput(t.extraNightPrice),
                                }));
                              }}
                              onChange={(e) => {
                                const rawValue = sanitizeDecimalInput(e.target.value);
                                setTierPriceInputs((prev) => ({
                                  ...prev,
                                  [t.nightNumber]: rawValue,
                                }));
                                updateTierByPrice(t.nightNumber, rawValue);
                              }}
                              onBlur={() => {
                                const rawValue = tierPriceInputs[t.nightNumber] ?? '';
                                updateTierByPrice(t.nightNumber, rawValue);
                                setTierPriceInputs((prev) => {
                                  const next = { ...prev };
                                  delete next[t.nightNumber];
                                  return next;
                                });
                              }}
                              sx={{ width: { xs: 100, sm: 120 } }}
                              disabled={t.readOnly}
                              slotProps={{
                                input: { endAdornment: <InputAdornment position="end" sx={{ mr: 0.5 }}>€</InputAdornment> },
                                htmlInput: { inputMode: 'decimal' }
                              }} />
                          </TableCell>
                          <TableCell align="right" sx={{ py: { xs: 0.75, sm: 1 } }}>
                            <TextField
                              size="small"
                              type="number"
                              value={Number(t.extraNightDiscountPct || 0).toFixed(0)}
                              onChange={(e) => updateTierByPct(t.nightNumber, e.target.value)}
                              sx={{ width: { xs: 100, sm: 120 } }}
                              disabled={t.readOnly}
                              slotProps={{
                                input: { endAdornment: <InputAdornment position="end" sx={{ mr: 0.5 }}>%</InputAdornment> },
                                htmlInput: { min: 0, max: 100, step: 1 }
                              }} />
                          </TableCell>
                          <TableCell align="right" sx={(t) => ({ fontWeight: 500, bgcolor: alpha(t.palette.info.main, 0.12), py: { xs: 1, sm: 1 } })}>
                            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 0.5 }}>
                              {formatCurrency(Number(t.cumulativePrice || 0))}
                            </Box>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {progressivePreview.rows.length <= 1 && (
                      <TableRow><TableCell colSpan={4} align="center" sx={{ py: 3, color: 'text.secondary' }}>Aucun palier. Pré-remplissage disponible.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          )}
          </Box>
        </LocalizationProvider>
    </FormDialog>
  );
}
