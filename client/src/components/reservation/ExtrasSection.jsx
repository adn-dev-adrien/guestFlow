import React, { useMemo } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Divider, Button, TextField, Chip,
  FormControlLabel, Switch, Tooltip
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArithmeticTextField from '../ArithmeticTextField';
import QuantityField from '../QuantityField';
import { useReservationForm, ReservationFormProvider } from './ReservationFormContext';
import StatusBadge from '../StatusBadge';
import { formatCurrency } from '../../utils/formatters';
import OptionRow from './OptionRow';
import OptionCategorySection from './OptionCategorySection';
import { COMPLEMENT_TOOLTIP, PRICE_TYPE_LABELS } from './extrasLabels';
import { useSlot } from '../../plugins/sdk/useSlot';
import { Contribution } from '../../plugins/sdk/Slot';
import { ARRIVAL_LINE_CAPTION, OFFERED_LINE_CAPTION, PAID_LABEL_CAPTION } from '../../constants/reservationLock';
import { resourceLineKey, displayedFloor } from '../../utils/arrivalLineKey';

const NO_ARRIVAL_LINES = {};

// specs/options/baby-bed-supplement.md §6 — the cot supplement is engine-derived and read-only, so the only
// honest reason to show its row is that the engine actually billed it. Keying on the quote rather
// than on the « Lits bébé » counter keeps the row and the récapitulatif in lockstep in every case
// the SERVER decides alone: no cot, a logement that doesn't charge for cots, and above all a
// booking taken before the supplement existed (§3.3) — announcing a price it will never bill.
const dormantBabyBedTest = (propertyOptions, pricingQuote) => {
  const babyBedOptionId = (propertyOptions || []).find((o) => o.autoOptionType === 'baby_bed')?.id;
  const babyBedBilled = babyBedOptionId != null
    && (pricingQuote?.optionLines || []).some((l) => !l.isCustom && Number(l.optionId) === Number(babyBedOptionId));
  return (o) => o?.autoOptionType === 'baby_bed' && !babyBedBilled;
};
const visibleOptionsOf = (propertyOptions, pricingQuote) => {
  const isDormant = dormantBabyBedTest(propertyOptions, pricingQuote);
  return (propertyOptions || [])
    .filter((o) => Number(o.displayToClient == null ? 1 : o.displayToClient) !== 0)
    .filter((o) => !isDormant(o));
};

/**
 * The « Options » list of one catalogue — the fiche's property, or (inside a property group) that property's own catalogue: the flat list, then the
 * server's category sections. Reads `propertyOptions`, `propertyOptionGroups`, `form` and the quote from the form context it stands in.
 */
function OptionsBlock() {
  const {
    form, propertyOptions, propertyOptionGroups, pricingQuote, bedLinenForcedOptionIds, lockedIncludedOptionIds,
  } = useReservationForm();
  const isDormantBabyBedOption = dormantBabyBedTest(propertyOptions, pricingQuote);
  const visiblePropertyOptions = visibleOptionsOf(propertyOptions, pricingQuote);
  if (visiblePropertyOptions.length === 0) return null;
  // Server-computed grouping (specs/options/option-categories.md §3 rule 4). Falls back to the flat list
  // when the payload predates the feature, so an older cached property detail still renders.
  const ungroupedOptions = (propertyOptionGroups?.ungrouped || visiblePropertyOptions)
    .filter((o) => !isDormantBabyBedOption(o));
  const optionGroups = (propertyOptionGroups?.groups || [])
    .map((group) => ({ ...group, options: (group.options || []).filter((o) => !isDormantBabyBedOption(o)) }))
    .filter((group) => group.options.length > 0);
  // "Enabled" here mirrors OptionRow's own rule: an explicit quantity, a bed-linen option forced on
  // by a property default (specs/linen/bed-config-in-linen-card.md §3 rule 4.bis), or a service included in
  // the rate (specs/tourist-tax/tourist-tax-included-services-deduction.md rule 4).
  const isOptionEnabled = (opt) => {
    const selected = form.selectedOptions.find((so) => so.optionId === opt.id);
    return Boolean(selected && Number(selected.quantity) > 0)
      || Boolean(bedLinenForcedOptionIds?.has(opt.id))
      || Boolean(lockedIncludedOptionIds?.has(opt.id));
  };
  // Rendered outside the collapse: what's selected, plus the options flagged `alwaysVisible`
  // (specs/options/option-categories.md §3 rule 9bis) — that's how « Petit déjeuner » keeps showing on every
  // fiche now that it lives under « Restauration ». Mirrors `isPinnedOption` server-side.
  const isOptionPinned = (opt) => Boolean(opt.alwaysVisible) || isOptionEnabled(opt);
  return (
    <Box>
      <Typography variant="sectionHeader" sx={{ fontSize: '0.95rem', mb: 1.5 }}>Options</Typography>
      <Stack spacing={1.25}>
        {ungroupedOptions.map((opt) => <OptionRow key={opt.id} opt={opt} />)}
      </Stack>
      {/* Categories (specs/options/option-categories.md §3 rules 7-11): collapsed sections after the
          flat list. The enabled/remaining split is the only client-side derivation here —
          it reads the operator's CURRENT, unsaved selection, which by definition can't come
          from the server. Membership and order do come from the server (`optionGroups`). */}
      {optionGroups.length > 0 && (
        <Stack spacing={2} sx={{ mt: 2 }}>
          {optionGroups.map((group) => (
            <OptionCategorySection
              key={group.category}
              category={group.category}
              pinned={group.options.filter((o) => isOptionPinned(o))}
              foldable={group.options.filter((o) => !isOptionPinned(o))}
              enabledCount={group.options.filter((o) => isOptionEnabled(o)).length}
            />
          ))}
        </Stack>
      )}
    </Box>
  );
}

/**
 * One property's options on a composed fiche (specs/reservations/multi-property-stays.md rules 15-17): that property's catalogue only, its lines
 * (each tagged with the property), its own « Comprise » defaults, the people placed there. The rows are the ordinary ones: they read a form context
 * scoped to the group, so the bed inputs of the linen card never show and every toggle names the property it acts on.
 *
 * Props: group { propertyId, name, adults, children, catalogue: { options, optionGroups } | null, defaults }
 */
function PropertyOptionGroup({ group }) {
  const ctx = useReservationForm();
  const scoped = useMemo(() => {
    const { form, composedLeadId, pricingQuote } = ctx;
    const inGroup = (line) => !line.mandatory && Number(line.propertyId ?? composedLeadId) === group.propertyId;
    const carried = new Set(form.selectedOptions.filter(inGroup).map((so) => Number(so.optionId)));
    const offeredDefaults = group.defaults.filter((d) => d.offered).map((d) => Number(d.optionId));
    return {
      ...ctx,
      form: { ...form, selectedOptions: form.selectedOptions.filter(inGroup) },
      propertyOptions: group.catalogue ? group.catalogue.options : [],
      propertyOptionGroups: group.catalogue ? group.catalogue.optionGroups : null,
      pricingQuote: pricingQuote ? { ...pricingQuote, optionLines: (pricingQuote.optionLines || []).filter((line) => line.isCustom || Number(line.propertyId ?? composedLeadId) === group.propertyId) } : pricingQuote,
      quantityPersons: group.adults + group.children,
      lockedIncludedOptionIds: new Set(ctx.reservationId ? offeredDefaults.filter((id) => carried.has(id)) : offeredDefaults),
      bedLinenForcedOptionIds: new Set(),
      firstEnabledBedLinenOptionId: null,
      bedLinenOptionEnabled: false,
      setOptionEnabled: (optionId, enabled) => ctx.setOptionEnabled(optionId, enabled, group.propertyId),
      setOptionQuantity: (optionId, quantity) => ctx.setOptionQuantity(optionId, quantity, group.propertyId),
      setOptionInComplement: (optionId, value) => ctx.setOptionInComplement(optionId, value, group.propertyId),
      setOptionCardOccurrences: (optionId, occurrences) => ctx.setOptionCardOccurrences(optionId, occurrences, group.propertyId),
      setOptionCardPersons: (optionId, persons) => ctx.setOptionCardPersons(optionId, persons, group.propertyId),
      setOptionTypedCount: (optionId, kind, count) => ctx.setOptionTypedCount(optionId, kind, count, group.propertyId),
    };
  }, [ctx, group]);
  return (
    <Box data-testid="option-property-group" role="group" aria-label={group.name}>
      <Typography variant="sectionHeader" component="h3" sx={{ fontSize: '1.05rem', mb: 1.5, overflowWrap: 'anywhere' }}>{group.name}</Typography>
      <ReservationFormProvider value={scoped}>
        {group.catalogue ? <OptionsBlock /> : <Typography variant="body2" color="text.secondary">Chargement des options…</Typography>}
      </ReservationFormProvider>
    </Box>
  );
}

/**
 * A stay-level article every composed stay of this kind carries — the « Forfait privatisation » (rule 13): its switch is locked ON with the badge
 * « Obligatoire »; no « Offrir », no price field, no quantity. What it costs is the server's line.
 *
 * Props: line { optionId, title, totalPrice }
 */
function MandatoryOptionRow({ line }) {
  return (
    <Card variant="outlined" data-testid="mandatory-option" sx={{ bgcolor: 'background.paper', borderColor: 'success.main' }}>
      <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography sx={{ fontWeight: 600 }}>{line.title}</Typography>
              <StatusBadge status="info" label="Obligatoire" />
            </Stack>
            <Typography variant="body2" color="text.secondary">{formatCurrency(line.totalPrice)}</Typography>
          </Box>
          <Switch checked disabled slotProps={{ input: { 'aria-label': line.title } }} />
        </Stack>
      </CardContent>
    </Card>
  );
}

/**
 * Options et ressources card: catalog options (incl. auto-timed), custom options, and resource pickers.
 * Reads everything from the reservation form context — no props.
 */
export default function ExtrasSection() {
  const {
    formSectionCardSx, lockedSectionSx, formSectionContentSx,
    form, propertyOptions, displayableResources, pricingQuote, storedSummary,
    quantityPersons, quantityNights, toDisplayedQuantity, toBaseQuantity, getQuantityMultiplier,
    setResourceEnabled, setResourceQuantity, setResourceSessions,
    addCustomOption, updateCustomOption, removeCustomOption, isReservationLocked,
    // specs/sas/mid-stay-extras-on-locked-fiche.md — the server-decided window and the floor of each line
    // sold at arrival; absent (older context) → the card behaves as before.
    extrasWindowOpen, arrivalLines: rawArrivalLines, frozenCustomOptionIds, paidCustomOptionIds,
    setResourceInComplement,
    isDevisMode, isPlatformSale,
    optionPropertyGroups, mandatoryOptionLines,
  } = useReservationForm();
  // multi-property-stays rule 15 — a composed fiche sells its options property by property, then the stay's own articles in a « Séjour » group.
  const composed = Array.isArray(optionPropertyGroups);
  const hasOptions = composed || visibleOptionsOf(propertyOptions, pricingQuote).length > 0;
  // The server lists only what is offered; a resource the stay carries but the catalogue hides comes
  // back from `frozenResources`, read-only (specs/plugins/plugins-phase-3c-hourly-resources.md rule 18).
  const offerableResources = displayableResources;
  // What plugins draw under a resource line (rule 21): the sessions of a resource sold by the hour.
  const resourceLineSlots = useSlot('reservation.resourceLine');
  const arrivalLines = rawArrivalLines || NO_ARRIVAL_LINES;
  // Inside the window the card is live again (rule 15); outside it the whole card stays locked.
  const extrasLocked = Boolean(isReservationLocked) && !extrasWindowOpen;
  // Rule 8 — a mid-stay sale goes to the end-of-stay complement whatever its routing: the switch would
  // do nothing, so it is frozen while the window is open.
  const routingLocked = extrasLocked || Boolean(extrasWindowOpen);
  // specs/sas/force-extras-complement-on-platform.md §3: non-direct platforms DEFAULT every operator-added
  // extra into Complément, but the per-line "Compl." toggle stays available so a line can be pulled
  // back out (rule 1bis). A muted caption explains the default. Only engine-derived auto-options keep
  // their toggle hidden — their routing is the algorithm's, not the operator's (rule 5).
  const isPlatformReservation = Boolean(isPlatformSale);
  // A freshly-added line carries no explicit `inComplement` flag yet; on a platform reservation it
  // defaults INTO Complément, so the toggle must read ON until the operator flips it. A DEVIS is the
  // exception: a quote shows the guest one total, so every extra starts inside the acompte/solde
  // split whatever the platform (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 17).
  const complementChecked = (value) => (value == null ? (isPlatformReservation && !isDevisMode) : Boolean(value));
  // Internal-only options (specs/linen/laundry-bath-mat.md §3 rule 11, e.g. the bath-mat option) are
  // never shown as selectable extras on the fiche — they're managed globally and counted in the
  // laundry/stock only. `displayToClient` absent → visible (back-compat).
  return (
    <Card variant="outlined" sx={{ ...formSectionCardSx, ...(extrasWindowOpen ? null : lockedSectionSx) }}>
      <CardContent sx={formSectionContentSx}>
        <Typography variant="sectionHeader" sx={{ mb: 2 }}>Options et ressources</Typography>
        {isPlatformReservation && !isDevisMode && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontStyle: 'italic' }}>
            Réservation plateforme — les extras sont placés en paiement complémentaire par défaut (modifiable par ligne).
          </Typography>
        )}
        <Stack spacing={2}>
          {composed ? (
            <>
              {optionPropertyGroups.map((group) => <PropertyOptionGroup key={group.propertyId} group={group} />)}
              {optionPropertyGroups.length === 0 && (
                <Typography variant="body2" color="text.secondary">Les logements du séjour donnent leurs options.</Typography>
              )}
              <Divider />
              <Box data-testid="option-stay-group">
                <Typography variant="sectionHeader" component="h3" sx={{ fontSize: '1.05rem', mb: 1.5 }}>Séjour</Typography>
                {(mandatoryOptionLines || []).length > 0 && (
                  <Stack spacing={1.25} sx={{ mb: 2 }}>
                    {mandatoryOptionLines.map((line) => <MandatoryOptionRow key={`${line.optionId}`} line={line} />)}
                  </Stack>
                )}
              </Box>
            </>
          ) : <OptionsBlock />}

          <>
            {hasOptions && !composed && <Divider />}
            <Box>
              <Stack direction="row" sx={{ mb: 1.5, alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="sectionHeader" sx={{ fontSize: '0.95rem' }}>Options personnalisées</Typography>
                <Button size="small" variant="outlined" onClick={addCustomOption} disabled={extrasLocked}>
                  Ajouter une ligne
                </Button>
              </Stack>
              {(form.customOptions || []).length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Aucune option personnalisée.
                </Typography>
              ) : (
                <Stack spacing={1.25}>
                  {(form.customOptions || []).map((line) => {
                    const soldAtArrival = line.customOptionId != null && (frozenCustomOptionIds || []).includes(Number(line.customOptionId));
                    const lineLocked = extrasLocked || soldAtArrival;
                    // Rule 123 — a free line already paid is named by its label: the server refuses its renaming, the field says so first.
                    const labelPaid = !soldAtArrival && line.customOptionId != null && (paidCustomOptionIds || []).includes(Number(line.customOptionId));
                    return (
                    <Card key={line.customKey} variant="outlined" sx={{ bgcolor: 'background.paper' }}>
                      <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                        <Stack spacing={1.25}>
                          <TextField
                            size="small"
                            label="Description"
                            value={line.description || ''}
                            onChange={(e) => updateCustomOption(line.customKey, { description: e.target.value })}
                            disabled={lineLocked || labelPaid}
                            fullWidth
                          />
                          {labelPaid && !extrasLocked && (
                            <Typography variant="caption" color="text.secondary" sx={{ mt: '4px !important' }}>
                              {PAID_LABEL_CAPTION}
                            </Typography>
                          )}
                          {soldAtArrival && (
                            <Typography variant="caption" color="text.secondary" sx={{ mt: '4px !important' }}>
                              {line.offered ? OFFERED_LINE_CAPTION : ARRIVAL_LINE_CAPTION}
                            </Typography>
                          )}
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { xs: 'stretch', sm: 'center' } }}>
                            {/* ArithmeticTextField (specs/reservations/reservation-price-arithmetic.md): text input
                                that accepts the French comma (« 12,5 ») and commits on Enter/blur. A
                                type="number" here turned « 12, » into an empty value → amount 0 → the
                                live recompute dropped the line entirely (bug 2026-07-20). */}
                            <ArithmeticTextField
                              size="small"
                              label={(pricingQuote?.vatRegime ?? storedSummary?.vatRegime)?.regime === 'not_subject' ? 'Prix' : 'Prix TTC'}
                              value={line.amount ?? 0}
                              onCommit={(v) => updateCustomOption(line.customKey, { amount: v === '' ? 0 : v })}
                              disabled={lineLocked}
                              sx={{ width: { xs: '100%', sm: 180 } }}
                            />
                            {/* Force-to-complement override (spec force-item-to-complement.md §6.4).
                                Small Switch + Tooltip pattern — see comment on the regular-option block
                                above. On platform reservations it defaults ON but stays editable
                                (specs/sas/force-extras-complement-on-platform.md §3 rule 1bis). */}
                            <Tooltip title={COMPLEMENT_TOOLTIP} arrow>
                              <FormControlLabel
                                sx={{ m: 0 }}
                                control={
                                  <Switch
                                    size="small"
                                    slotProps={{ input: { 'aria-label': 'Forcer en complément' } }}
                                    checked={complementChecked(line.inComplement)}
                                    onChange={(e) => updateCustomOption(line.customKey, { inComplement: e.target.checked })}
                                    disabled={routingLocked}
                                  />
                                }
                                label={<Typography variant="caption" sx={{ color: 'text.secondary' }}>Compl.</Typography>}
                              />
                            </Tooltip>
                            <Button color="error" variant="text" onClick={() => removeCustomOption(line.customKey)} disabled={lineLocked}>
                              Supprimer
                            </Button>
                          </Stack>
                        </Stack>
                      </CardContent>
                    </Card>
                    );
                  })}
                </Stack>
              )}
            </Box>
          </>

          {offerableResources.length > 0 && (
            <>
              {hasOptions && !composed && <Divider />}
              <Box>
                <Typography variant="sectionHeader" sx={{ fontSize: '0.95rem' }} gutterBottom>Ressources</Typography>
                <Stack spacing={1.25}>
                  {offerableResources.map(resource => {
                    const selected = form.selectedResources.find(sr => sr.resourceId === resource.id);
                    const enabled = Boolean(selected && Number(selected.quantity) > 0);
                    // specs/plugins/plugins-phase-3c-hourly-resources.md rule 4 — hours for `per_hour` only.
                    const isPerHour = resource.priceType === 'per_hour';
                    const isHourlyScheduled = Boolean(resource.showsPlanningCard) && isPerHour;
                    const readOnly = Boolean(resource.readOnly);
                    const hasFreeFirstHour = isPerHour && Number(resource.freeMinutes || 0) >= 60;
                    // A read-only line is already on the stay: it is never « Indispo ».
                    const unavailable = !readOnly && Number(resource.available || 0) <= 0;
                    const requestedTooMuch = selected && Number(selected.quantity || 0) > Number(resource.available || 0);
                    const resourceConflict = Boolean(selected) && !isPerHour && (unavailable || requestedTooMuch);
                    const arrivalLine = arrivalLines[resourceLineKey(resource.id)];
                    let factorHint = '';
                    if (resource.priceType === 'per_person') factorHint = `×${quantityPersons} pers.`;
                    else if (resource.priceType === 'per_night') factorHint = `×${quantityNights} j.`;
                    else if (resource.priceType === 'per_person_per_night') factorHint = `×${quantityPersons} pers. ×${quantityNights} j.`;
                    return (
                      <Card
                        key={resource.id}
                        variant="outlined"
                        sx={(t) => ({
                          borderColor: resourceConflict
                            ? 'error.main'
                            : unavailable
                              ? 'grey.400'
                              : enabled
                                ? 'info.main'
                                : 'divider',
                          bgcolor: 'background.paper',
                          opacity: unavailable ? 0.72 : 1,
                          boxShadow: enabled && !resourceConflict ? `0 0 0 1px ${alpha(t.palette.info.main, 0.12)}` : 'none',
                          transition: 'background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease',
                        })}
                      >
                        <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { xs: 'flex-start', sm: 'flex-start' }, justifyContent: 'space-between' }}>
                            <Box flex={1}>
                              <Typography sx={{ fontWeight: 600 }}>{resource.name}</Typography>
                              <Typography variant="body2" color={resourceConflict ? 'error.main' : 'text.secondary'}>
                                {unavailable
                                  ? 'Déjà réservée'
                                  : `${formatCurrency(resource.price)} ${PRICE_TYPE_LABELS[resource.priceType] || ''}${factorHint ? ` • ${factorHint}` : ''}${!isPerHour ? ` • ${resource.available} dispo` : ''}`}
                              </Typography>
                              {arrivalLine && (
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                  {arrivalLine.reason === 'offered' ? OFFERED_LINE_CAPTION : ARRIVAL_LINE_CAPTION}
                                </Typography>
                              )}
                              {hasFreeFirstHour && (
                                <Typography variant="caption" sx={{ color: 'success.main', fontWeight: 600 }}>
                                  1ère heure offerte pour ce logement
                                </Typography>
                              )}
                            </Box>
                            <Stack spacing={0.5} sx={{ alignItems: 'flex-end' }}>
                              <FormControlLabel
                                sx={{ m: 0 }}
                                control={<Switch checked={enabled} onChange={(e) => setResourceEnabled(resource.id, e.target.checked)} disabled={unavailable || readOnly || Boolean(arrivalLine)} />}
                                label={unavailable ? 'Indispo' : ''}
                              />
                            </Stack>
                          </Stack>

                          {/* Same layout as the option card (uniform): the [Qté | spacer] + [Compl + Total]
                              row first, then — for an hourly resource — the session editor below (mirrors
                              the option's occurrence checklist placement). */}
                          {readOnly && (
                            <Box sx={{ mt: 1 }}>
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>Prix figé : {formatCurrency(selected?.totalPrice || 0)}</Typography>
                              <Typography variant="caption" color="text.secondary">{resource.readOnlyReason}</Typography>
                            </Box>
                          )}
                          {enabled && !readOnly && (
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1, alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}>
                              {/* An hourly-scheduled resource keeps its « Heures » field: the hours are
                                  what is SOLD here, and they get placed on real slots with the guest
                                  during the arrival SAS. The field used to be hidden behind a spacer,
                                  which left the Switch as the only control and the line worth nothing
                                  until a session was typed in
                                  (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.1 rule 4). */}
                              <QuantityField
                                size="small"
                                label={isPerHour ? 'Heures' : 'Qté'}
                                min={arrivalLine ? displayedFloor(toDisplayedQuantity(arrivalLine.minQuantity, resource.priceType), isPerHour) : 1}
                                max={isPerHour ? undefined : (resource.available || 0) * getQuantityMultiplier(resource.priceType)}
                                value={selected ? toDisplayedQuantity(selected.quantity, resource.priceType) : getQuantityMultiplier(resource.priceType)}
                                onCommit={(v) => setResourceQuantity(resource.id, toBaseQuantity(v, resource.priceType))}
                                error={resourceConflict}
                                helperText={
                                  resourceConflict ? 'Ressource non dispo sur ces dates'
                                    : isHourlyScheduled ? 'Heures vendues — planifiées au check-in.'
                                      : isPerHour ? 'La quantité correspond au nombre d\'heures.' : ''
                                }
                                disabled={extrasLocked}
                                sx={{ width: { xs: '100%', sm: 200 } }}
                              />
                              <Stack direction="row" spacing={1} sx={{ width: { xs: '100%', sm: 'auto' }, alignItems: 'center', justifyContent: 'flex-end' }}>
                                {/* Force-to-complement override (spec force-item-to-complement.md §6.4).
                                    Small Switch + Tooltip pattern, mirrors the option block above. On
                                    platform reservations it defaults ON but stays editable
                                    (specs/sas/force-extras-complement-on-platform.md §3 rule 1bis). */}
                                <Tooltip title={COMPLEMENT_TOOLTIP} arrow>
                                  <FormControlLabel
                                    sx={{ m: 0 }}
                                    control={
                                      <Switch
                                        size="small"
                                        slotProps={{ input: { 'aria-label': 'Forcer en complément' } }}
                                        checked={complementChecked(selected?.inComplement)}
                                        onChange={(e) => setResourceInComplement(resource.id, e.target.checked)}
                                        disabled={routingLocked}
                                      />
                                    }
                                    label={<Typography variant="caption" sx={{ color: 'text.secondary' }}>Compl.</Typography>}
                                  />
                                </Tooltip>
                                <Chip
                                  size="small"
                                  color="primary"
                                  variant="outlined"
                                  label={`Total: ${formatCurrency(selected?.totalPrice || 0)}`}
                                />
                              </Stack>
                            </Stack>
                          )}

                          {enabled && !readOnly && resourceLineSlots.filter((c) => c.appliesTo(resource, { isDevis: Boolean(isDevisMode) })).map(({ key, pluginId, Component }) => (
                            <Contribution key={`${pluginId}:${key}`} pluginId={pluginId}>
                              <Component
                                resource={resource}
                                sessions={selected?.sessions}
                                stay={{ startDate: form.startDate, endDate: form.endDate, checkInTime: form.checkInTime, checkOutTime: form.checkOutTime }}
                                onSessionsChange={(next) => setResourceSessions(resource.id, next)}
                                disabled={extrasLocked}
                              />
                            </Contribution>
                          ))}
                        </CardContent>
                      </Card>
                    );
                  })}
                </Stack>
              </Box>
            </>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}
