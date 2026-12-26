/**
 * PropertyTariffTab — « Tarifs » tab of the property page (specs/settings/settings-rationalization.md
 * rules 21-22, settings-fewer-fields rule 27): one summary line per season (recipe or manual) with the entry to « Gestion tarifaire », the
 * extra-guest price, the tourist tax, and a pointer to the stay VAT rate.
 *
 * When the seasons carry their own extra-guest price (written by a tariff recipe), the extra-guest
 * fields are read-only: those seasons override the property values (pricing.js), with or without the
 * recipe plugin. Each season's line then shows its own extra-guest price.
 *
 * Props:
 *   property, form, errors, updateField(field, value), onZeroFocus(event), canManage,
 *   onOpenTariffs() — navigates to the pricing page; getSortedSeasonRanges(rule)
 */
import React from 'react';
import { Link as RouterLink } from 'react-router';
import {
  Alert, Box, Button, Card, CardContent, FormControl, FormHelperText, InputLabel, Link, MenuItem, Select,
  TextField, Typography,
} from '@mui/material';
import { displayDate, formatCurrency } from '../../utils/formatters';
import { usePlugin } from '../../hooks/usePlugins';
import { TARIFF_RECIPES } from '../../constants/plugins';
import useVatRegime from '../../hooks/useVatRegime';
import { localIsoToday } from '../../utils/isoDay';

export default function PropertyTariffTab({
  property, form, errors = {}, updateField, onZeroFocus, canManage, onOpenTariffs, getSortedSeasonRanges,
}) {
  // « Sans TVA » (specs/accounting/vat-optional-mode.md rule 12f): the prices are simply what the guest pays.
  const { state: vatState } = useVatRegime();
  const notSubject = Boolean(vatState && vatState.inForce && vatState.inForce.regime === 'not_subject');
  // Without the tariff-recipes plugin the seasons read as manual ones (specs/plugins/plugins-phase-0-foundation.md rule 16).
  const recipesOn = usePlugin(TARIFF_RECIPES);
  const recipe = recipesOn ? property.tariffRecipeId : null;
  const today = localIsoToday();
  // The next range of each season, the seasons in the order they come; one with nothing left to sell goes last.
  const seasons = (property.pricingRules || [])
    .map((r) => ({ ...r, next: getSortedSeasonRanges(r).find((range) => range.endDate >= today) || null }))
    .sort((a, b) => (a.next ? a.next.startDate : '9999').localeCompare(b.next ? b.next.startDate : '9999'));
  // Seasons that carry their own extra-guest price are priced with it, plugin or not: the column and
  // the notice follow the data the engine applies, not the plugin.
  const perSeason = seasons.some((r) => r.extraGuestPrice != null || (r.extraGuestTiers && r.extraGuestTiers !== '[]'));
  const number = (field, label, helperText, step = 0.01) => (
    <TextField
      label={label}
      type="number"
      value={form[field] ?? 0}
      onChange={(e) => updateField(field, e.target.value)}
      onFocus={onZeroFocus}
      fullWidth
      size="small"
      error={Boolean(errors[field])}
      helperText={errors[field] || helperText}
      slotProps={{ htmlInput: { min: 0, step } }}
    />
  );

  return (
    <>
      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' }, gap: 1.5, mb: 1.5, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Box>
              <Typography variant="sectionHeader" sx={{ display: 'block' }}>Saisons et prix</Typography>
              <Typography variant="body2" color="text.secondary">
                {recipe
                  ? <>Recette <strong>{recipe}{property.tariffRecipeVersion ? ` (v${property.tariffRecipeVersion})` : ''}</strong> : elle fixe les saisons, les prix, les séjours minimum et le supplément voyageur.</>
                  : 'Saisons saisies à la main.'}
              </Typography>
            </Box>
            <Button variant="contained" onClick={onOpenTariffs} disabled={!canManage}>Ouvrir la gestion tarifaire</Button>
          </Box>
          {/* One line per season (settings-10): the full table, with its ranges, lives on « Gestion tarifaire ». */}
          <Box component="ul" aria-label="Saisons" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column' }}>
            {seasons.map((r) => {
              const { next } = r;
              return (
                <Box
                  component="li"
                  key={r.id}
                  sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { sm: 'center' }, justifyContent: 'space-between', gap: { xs: 0.25, sm: 2 }, py: 1.25, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                    <Box sx={{ width: 12, height: 12, borderRadius: '50%', flex: '0 0 auto', bgcolor: (t) => r.color || t.palette.primary.main }} />
                    <Typography variant="body1" noWrap>{r.label}</Typography>
                  </Box>
                  <Typography variant="body2" color="text.secondary">
                    {[
                      `${formatCurrency(Number(r.pricePerNight || 0))} la nuit${(r.pricingMode || 'fixed') === 'progressive' ? ' (dégressif)' : ''}`,
                      `${r.minNights} nuit${Number(r.minNights) > 1 ? 's' : ''} min.`,
                      perSeason && r.extraGuestPrice ? `voyageur suppl. ${formatCurrency(Number(r.extraGuestPrice))}` : null,
                      next ? `${displayDate(next.startDate)} → ${displayDate(next.endDate)}` : 'aucune période à venir',
                    ].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
              );
            })}
            {seasons.length === 0 && (
              <Typography component="li" variant="body2" color="text.secondary" sx={{ py: 1 }}>Aucune saison tarifaire</Typography>
            )}
          </Box>
        </CardContent>
      </Card>

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Typography variant="sectionHeader" gutterBottom sx={{ display: 'block' }}>Voyageurs supplémentaires</Typography>
          {perSeason ? (
            <Alert severity="info" variant="outlined">
              Fixé saison par saison (indiqué sur chaque saison) : modifiable dans la gestion tarifaire.
            </Alert>
          ) : (
            <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
              {number('basePriceIncludedGuests', 'Personnes incluses dans le prix', 'Au-delà, le supplément s\'applique.', 1)}
              {number('extraGuestPrice', 'Supplément par personne (€)', '0 = pas de supplément.')}
              <FormControl fullWidth size="small">
                <InputLabel id="extra-guest-unit-label">Unité du supplément</InputLabel>
                <Select
                  labelId="extra-guest-unit-label"
                  label="Unité du supplément"
                  value={form.extraGuestPriceUnit ?? 'per_stay'}
                  onChange={(e) => updateField('extraGuestPriceUnit', e.target.value)}
                >
                  <MenuItem value="per_stay">par séjour</MenuItem>
                  <MenuItem value="per_night">par nuit</MenuItem>
                </Select>
                <FormHelperText>« par nuit » suit la dégressivité de la saison</FormHelperText>
              </FormControl>
            </Box>
          )}
        </CardContent>
      </Card>

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Typography variant="sectionHeader" gutterBottom sx={{ display: 'block' }}>Taxe de séjour</Typography>
          <FormControl fullWidth size="small" sx={{ mt: 1, mb: 2 }}>
            <InputLabel>Mode de calcul</InputLabel>
            <Select
              label="Mode de calcul"
              value={form.touristTaxMode ?? 'per_day_per_person'}
              onChange={(e) => updateField('touristTaxMode', e.target.value)}
            >
              <MenuItem value="per_day_per_person">Par jour et par adulte</MenuItem>
              <MenuItem value="percentage_accommodation">% du montant hébergement</MenuItem>
              <MenuItem value="percentage_and_fixed">% + montant fixe</MenuItem>
            </Select>
          </FormControl>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {form.touristTaxMode === 'per_day_per_person' && number('touristTaxPerDayPerPerson', 'Taxe (€/jour/adulte)')}
            {form.touristTaxMode !== 'per_day_per_person' && (
              <>
                {number('touristTaxPercentage', 'Pourcentage commune (%)', 'Appliqué au prix moyen HT de la nuit par occupant')}
                {number('touristTaxDepartmentPercentage', 'Pourcentage additionnel départemental (%)', 'Pourcentage additionnel appliqué sur la part communale')}
              </>
            )}
            {form.touristTaxMode === 'percentage_and_fixed' && number('touristTaxFixedAmount', 'Montant fixe (€)', 'Montant fixe par nuit et par adulte, ajouté au pourcentage')}
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Qui collecte la taxe sur chaque plateforme se règle dans{' '}
            <Link component={RouterLink} to="/settings/plateformes">Plateformes</Link>.{' '}
            {notSubject ? 'Prix payés par le client.' : (
              <>
                Tous les montants sont TTC ; le taux de TVA des séjours se règle dans{' '}
                <Link component={RouterLink} to="/settings/tva-exercice">TVA &amp; exercice</Link>.
              </>
            )}
          </Typography>
        </CardContent>
      </Card>
    </>
  );
}
