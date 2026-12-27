import React, { useContext, useState } from 'react';
import { Box, Stack, Typography, Divider, Button, Chip, IconButton, Tooltip } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import SyncIcon from '@mui/icons-material/Sync';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import StatusBadge from './StatusBadge';
import { HeldContext, SummaryCard, SummaryRow, SummaryGroupLabel, OfferButton, OfferedAmount, CoverageFrame } from './fiche/SummaryRows';
import PaymentCoverageChips from './fiche/PaymentCoverageChips';
import CompositionLines from './reservation/CompositionLines';
import ExtraGuestRow from './ExtraGuestRow';
import { formatCurrency, displayDate } from '../utils/formatters';
import { touchHitArea } from '../utils/touchHitArea';
import { COMPLEMENT_LABELS, COMPLEMENT_BREAKDOWN_LABELS } from '../constants/complements';

// Discreet italic gray chip surfaced next to a line that is routed to the Complément bucket
// (spec force-item-to-complement.md §6.2). When `onClick` is provided, the chip becomes a
// toggle the user can click to flip the line in/out of Complément directly from the summary.
// `active=false` renders a faded "+ compl." hint instead of the bold "compl." chip so the
// user discovers the affordance without it being visually loud.
// specs/pricing/pricing-components.md rule 108 — an offered paid line whose money was refunded stays offered: sold again, it is a new line.
const REFUNDED_SUFFIX = ' · remboursée';

function ComplementChip({ active = true, onClick, readOnly = false }) {
  const held = useContext(HeldContext);
  const clickable = Boolean(onClick) && !readOnly && !held;
  return (
    <Chip
      size="small"
      variant="outlined"
      label={active ? 'compl.' : '+ compl.'}
      clickable={clickable}
      onClick={clickable ? (e) => { e.stopPropagation(); onClick(!active); } : undefined}
      sx={{
        ml: 0.5,
        height: 18,
        fontSize: 10,
        fontStyle: 'italic',
        color: active ? 'text.secondary' : 'text.disabled',
        borderColor: active ? 'divider' : 'transparent',
        opacity: active ? 1 : 0.55,
        cursor: clickable ? 'pointer' : 'default',
        '& .MuiChip-label': { px: 0.75 },
        '&:hover': clickable ? { opacity: 1, borderColor: 'divider', bgcolor: 'action.hover' } : undefined,
        // specs/plugins/plugins-phase-p-productisation.md rule 39 — 18 px on screen, 44 px under a finger.
        ...(clickable ? touchHitArea : {}),
      }}
    />
  );
}

// Compute the split contributions of a line for PricingSummary rendering. Three outcomes:
//   - `forced`: the line lives 100 % in Complément → single row with chip + full total.
//   - `split`:  the line grew after payment(s) → two rows (snapshot portion without chip,
//               delta with chip).
//   - `simple`: current behaviour (no chip, single row).
function getLineSplit(line, totalPrice) {
  if (Number(line?.inComplement || 0) === 1) {
    return { kind: 'forced', snapshot: 0, delta: Number(totalPrice || 0) };
  }
  const acompte = Number(line?.acompteContribTtc || 0);
  const solde = Number(line?.soldeContribTtc || 0);
  const snapshot = acompte + solde;
  if (snapshot > 0 && Number(totalPrice || 0) - snapshot > 0.005) {
    return { kind: 'split', snapshot, delta: Number(totalPrice || 0) - snapshot };
  }
  return { kind: 'simple', snapshot: Number(totalPrice || 0), delta: 0 };
}

/**
 * PricingSummary — presentational right-panel pricing summary for the reservation/devis editor.
 *
 * Renders a server-computed `quote` (no business math here): accommodation price (engine struck /
 * manual green), options & resources (each with an "Offrir" toggle), extra-guest surcharge, tourist
 * tax (+ detail and offered-by-platform note), VAT breakdown, stay total TTC, deposit, balance, caution.
 * Owns its three display-detail toggles internally; lifts the "Offrir" interactions to the page.
 *
 * Props:
 *   quote                          server pricing quote (may be null before first calc); its `accommodationDetail` { lines, total } feeds the « Prix hébergement › » fold
 *                                  (rules 78-79 of the payment ledger spec: the label is the toggle, « N nuits » + the coverage words are one caption)
 *   form                           the form fields read for display (dates, amounts, paid flags, platform)
 *   offeredOptionIds               Set of option ids currently offered
 *   propertyOptions, availableResources   catalogs used for titles/hints
 *   isIcalSource                   whether the reservation came from an iCal import
 *   selectedProperty               for the property name + VAT % fallbacks
 *   parsedTotalPrice               number|null — engine accommodation price (struck when discounted)
 *   accommodationDiscountedPriceDisplay   string — effective accommodation price shown in green
 *   onToggleExtraGuestOffered(next)
 *   onToggleCompositionSurchargeOffered(propertyId, next)  — offer / bill the extra-guest surcharge of one property of a composed stay
 *   onToggleOptionOffered(optionId, next)
 *   onToggleCustomOptionOffered(customKey, next)
 *   onToggleResourceOffered(resourceId, next)
 *   onToggleOptionInComplement(optionId, isAuto, next)   — flip a regular OR auto option in/out
 *                                                          of Complément directly from the summary
 *   onToggleCustomOptionInComplement(customKey, next)
 *   onToggleResourceInComplement(resourceId, next)
 *   onToggleTouristTaxInComplement(next)
 *   touristTaxInComplementLocked — the server's rule 20 reason is set: the chip reads, it does not toggle
 *   isRefundedLine(kind, line)     true for an offered paid line whose money a refund gave back (the server's `refundedLoweredLines`,
 *                                  specs/pricing/pricing-components.md rule 108): it reads « ✓ Offert · remboursée » and cannot be put back
 *   mode                           'live' (default) | 'stored' — the quote is then the server's `storedSummary`
 *                                  (specs/payments/reservation-payment-ledger.md rules 50-52): the same sections,
 *                                  labels and rows, with every per-line control left out, since a value
 *                                  shown as stored is never edited in place
 *   topNotice                      node rendered above « Prix hébergement » (the platform price alert)
 *   heldReason                     string|null — set while the fiche is not the server's (re-read, save, logement switch):
 *                                  every « Offrir » and « compl. » toggle and « Recalculer la taxe de séjour » is disabled, and
 *                                  the reason reads under the title (specs/pricing/pricing-components.md rule 101)
 *   showCoverage                   the fiche shows its stored money (nothing edited): the live quote's lines then carry the server's `coverage` and `payments`
 *                                  (specs/payments/fiche-payment-coverage.md rule 13); `mode: 'stored'` shows them always
 *   ledger                         the server's `ledger` of a reservation (`closing`, `nextDueKey`, rows): the summary then ends on « Reste à percevoir » and
 *                                  leaves out the payment chips and the acompte, solde and caution lines, which « Finance » carries
 *                                  (specs/reservations/reservation-fiche-declutter.md rules 12, 22). Absent (a quote): the summary announces the acompte and the solde.
 *   collect                        { label, onClick } | null — « Encaisser · <row> <amount> », the filled button under « Reste à percevoir » (from lg: below lg it sits in the sticky bar)
 *   ledgerRows                     the stored ledger's rows: a paid acompte, solde or complement whose split payment left a reste
 *                                  reads the server's state (« Perçu en partie »), not « payé »
 *                                  (specs/payments/mixed-method-payments.md rule 16, audit R34-C-L3)
 */
export default function PricingSummary({
  quote,
  form,
  offeredOptionIds,
  propertyOptions = [],
  availableResources = [],
  isIcalSource,
  selectedProperty,
  parsedTotalPrice,
  accommodationDiscountedPriceDisplay,
  onToggleExtraGuestOffered,
  onToggleCompositionSurchargeOffered,
  onToggleOptionOffered,
  onToggleCustomOptionOffered,
  onToggleResourceOffered,
  onToggleOptionInComplement,
  onToggleCustomOptionInComplement,
  onToggleResourceInComplement,
  onToggleTouristTaxInComplement,
  touristTaxInComplementLocked = false,
  // specs/sas/mid-stay-extras-on-locked-fiche.md — inside the window the routing is the server's and a
  // line sold at arrival can be neither offered nor un-offered.
  routingLocked = false,
  isFrozenLine = () => false,
  isRefundedLine = () => false,
  // specs/tourist-tax/tourist-tax-freeze-past-with-refresh.md — a past reservation's tourist tax is frozen; show a
  // refresh button next to the label to force a live recompute.
  isTouristTaxFrozen = false,
  onRefreshTouristTax,
  mode = 'live',
  topNotice = null,
  ledger = null,
  collect = null,
  ledgerRows = null,
  heldReason = null,
  showCoverage = false,
}) {
  const held = Boolean(heldReason);
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('lg'));
  const stored = mode === 'stored';
  // A devis offering its installments: one payment line, no « Acompte 0,00 € » beside the plan (quote-full-or-installments rule 31).
  const singlePaymentOffer = Array.isArray(quote?.paymentOffer?.installments) && !(Number(form.depositAmount) > 0) && !form.depositPaid;
  // specs/payments/fiche-payment-coverage.md rule 13 — the stored fiche says what paid each line; the live quote of a fiche being edited says nothing of it.
  const coverageOn = stored || showCoverage;
  const covered = (line) => (coverageOn && line ? line.coverage || null : null);
  const withCoverage = (line, key, render) => <CoverageFrame key={`covered-${key}`} coverage={covered(line)}>{render()}</CoverageFrame>;
  // Rule 16 — a target paid with a reste still due is not settled: its badge says what the ledger says.
  const partialLabel = (keys) => {
    const wanted = [].concat(keys);
    const row = (ledgerRows || []).find((r) => r && wanted.includes(r.key));
    return row && row.split && (row.split.remainders || []).length > 0 ? row.stateLabel : null;
  };
  const paidBadge = (key, label) => {
    const partial = partialLabel(key);
    return partial ? <StatusBadge status="warning" label={partial} /> : <StatusBadge status="success" label={label} />;
  };
  const lockChip = (chip) => {
    if (!routingLocked && !stored) return chip;
    return chip === 'on' ? 'readonly' : (chip === 'off' ? null : chip);
  };
  const [showNightlyBreakdown, setShowNightlyBreakdown] = useState(false);
  const [showTouristTaxDetail, setShowTouristTaxDetail] = useState(false);

  // The server's night count; 0 before dates are chosen, and then no count is shown.
  const nights = Number(quote?.nights) > 0 ? Number(quote.nights) : 0;
  const touristTaxLabel = String(quote?.touristTaxLabel || '').trim();
  const touristTaxTotal = Number(quote?.touristTaxTotal ?? form.touristTaxTotal ?? 0);
  const touristTaxOriginalTotal = Number(quote?.touristTaxOriginalTotal ?? touristTaxTotal);
  const touristTaxUnitAmount = Number(quote?.touristTaxUnitAmount || 0);
  const touristTaxAdultsCount = Number(quote?.touristTaxAdultsCount || 0);
  const touristTaxNights = Number(quote?.touristTaxNights || nights || 0);
  const touristTaxIncludedDeduction = Number(quote?.touristTaxIncludedInRateDeduction || 0);
  const touristTaxBaseBeforeDeduction = Number(quote?.touristTaxBaseBeforeDeduction || 0);
  const touristTaxFrozenAt = quote?.touristTaxFrozenAt || null;
  const touristTaxAddedGuestsAmount = Number(quote?.touristTaxAddedGuestsAmount || 0);
  const touristTaxBrutInconsistent = Boolean(quote?.touristTaxBrutInconsistent);
  const optionsSelected = quote?.optionLines || [];
  // specs/reservations/multi-property-stays.md rules 15, 18 — on a composed stay each option line names the property it is sold on, and the cleanings of the
  // properties read as ONE « Ménage » line whose detail lists each property's own amount (the server's `totalPrice` of each line).
  const propertyNameOf = (propertyId) => {
    const group = ((quote?.composition?.optionGroups) || []).find((g) => Number(g.propertyId) === Number(propertyId));
    return group ? group.name : null;
  };
  // The merged « Ménage » line is the server's (`quote.composedCleaning`: total and per-property detail, cleaning judged by `isCleaningOption`); the lines it
  // merges are left out of the list.
  const composedCleaning = quote?.composedCleaning || null;
  const mergedCleaning = Boolean(composedCleaning);
  const isMergedCleaningLine = (so) => mergedCleaning && !so.isCustom && composedCleaning.lines.some(
    (line) => Number(line.optionId) === Number(so.optionId) && Number(line.propertyId) === Number(so.propertyId),
  );
  const shownOptionLines = mergedCleaning ? optionsSelected.filter((so) => !isMergedCleaningLine(so)) : optionsSelected;
  const resourcesSelected = quote?.resourceLines || [];
  const extraGuestCount = Number(quote?.extraGuestCount || 0);
  const includedGuests = Number(quote?.includedGuests || 0);
  const extraGuestUnitPrice = Number(quote?.extraGuestUnitPrice || 0);
  const extraGuestSurchargeOriginal = Number(quote?.extraGuestSurchargeOriginal || 0);
  const extraGuestSurchargeOffered = Boolean(quote?.extraGuestSurchargeOffered ?? form.extraGuestSurchargeOffered);
  // A tiered supplement can be billed while the property's single `extraGuestPrice` is 0 — the
  // amount, not the unit price, is what proves there is something to show.
  const hasExtraGuestSurcharge = extraGuestCount > 0 && extraGuestSurchargeOriginal > 0
    && (extraGuestUnitPrice > 0 || Boolean(quote?.extraGuestTiersLabel));
  const extraGuestPerNight = quote?.extraGuestPriceUnit === 'per_night';
  // Tiered supplement: the server phrases the rule (« 15,00 € la 1ʳᵉ nuit, puis 8,00 €/nuit »)
  // because no single unit price describes it (specs/tariff-events-and-extra-guest-tiers §3.1).
  const extraGuestTiersLabel = quote?.extraGuestTiersLabel || null;
  // specs/platforms/platform-extra-guest-complement.md §3.5 rule 16 — on a pinned brut the supplement splits in
  // two: the part the platform billed (in the brut, never offered) and the guests added since (in the
  // complement, offerable). `platformPaidGuests` is only set when a brut is pinned.
  const platformPaidGuests = quote?.platformPaidGuests ?? null;
  const brutPinned = platformPaidGuests != null;
  const extraGuestComplementCount = Number(quote?.extraGuestComplementCount || 0);
  const extraGuestComplementOriginal = Number(quote?.extraGuestComplementOriginal || 0);
  const extraGuestInBrutCount = Number(quote?.extraGuestInBrutCount || 0);
  const extraGuestInBrutAmount = Number(quote?.extraGuestInBrutSurcharge || 0);
  const optionsTotal = Number(quote?.optionsTotal || 0);
  const resourcesTotal = Number(quote?.resourcesTotal || 0);
  const discountAmount = Number(quote?.discountAmount || 0);
  // specs/pricing/pricing-components.md §3 rule 15 — one VAT line per rate, ready to render from the server
  // (`vatByRate: [{ rate, label, base, vat }]`); a « Sans TVA » stay gets none.
  const vatByRate = Array.isArray(quote?.vatByRate) ? quote.vatByRate : [];
  const totalNetPrice = Number(quote?.totalNetPrice || 0);
  // « Sans TVA » (specs/accounting/vat-optional-mode.md rule 12a): the server's mention replaces the VAT lines.
  const vatMention = quote?.vatRegime?.regime === 'not_subject' ? quote.vatRegime.legalMentionText : null;

  // The engine resolves who collects the tax (per-platform flag on `ical_sources`, see
  // `pricing.js#isPlatformCollectingTouristTax`). The summary mirrors that decision:
  //   - collected + remitted by the platform → amount shown normally with a « Plateforme » tag (NOT
  //     « offert »: it isn't free, just handled platform-side) + the "Collectée par la plateforme" caption.
  //   - owner-collected non-direct → not crossed out, shown as "À collecter à l'arrivée" and
  //     scheduled in the complement (engine wires this through `touristTaxCollectedOnArrival`).
  //   - direct → not crossed out, kept in the balance (legacy behaviour).
  // Before the first quote comes back, fall back to the legacy heuristic so the panel does not
  // visually flicker on initial render.
  const isTouristTaxOffered = quote
    ? Boolean(quote.touristTaxOfferedByPlatform)
    : (isIcalSource || (String(form.platform || '').toLowerCase() !== 'direct'));
  const isTouristTaxCollectedOnArrival = Boolean(quote?.touristTaxCollectedOnArrival);
  // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 9 — when the operator stated what the
  // platform actually withheld, that figure is the one to print and to deduct: it is the platform's,
  // where `touristTaxOriginalTotal` is only our estimate of it. Empty → the estimate, as before.
  const platformTouristTaxWithheld = quote?.platformTouristTaxWithheld == null
    ? null : Number(quote.platformTouristTaxWithheld);
  const touristTaxPlatformAmount = quote?.touristTaxPlatformAmount != null
    ? Number(quote.touristTaxPlatformAmount)
    : (platformTouristTaxWithheld ?? touristTaxOriginalTotal);
  const touristTaxDisplayedAmount = isTouristTaxOffered ? touristTaxPlatformAmount : touristTaxTotal;

  // specs/sas/force-extras-complement-on-platform.md §3 rule 4: on non-direct platforms, every
  // extras line is server-forced to inComplement = 1. The per-line <ComplementChip> here is
  // therefore meaningless (no toggle to expose) and is hidden. The "Offert/Offrir" button
  // stays — a geste commercial works the same on platform and direct reservations.
  // specs/plugins/plugins-phase-p-productisation.md rule 45 — the server says whether the stay is a platform
  // SALE: a channel « Compté comme vente directe » reads as a direct one.
  const isPlatformReservation = Boolean(quote?.platformSale);
  // specs/payments/reservation-payment-ledger.md rules 78-79 — the server's lines (nights, extra-guest surcharge) and its total: rendered, never summed here.
  const accommodationLines = quote?.accommodationDetail?.lines || [];
  const unpricedNights = Array.isArray(quote?.unpricedNights) ? quote.unpricedNights : [];

  return (
    <SummaryCard
      subtitle={quote?.composition?.display?.propertyLabel || selectedProperty?.label || selectedProperty?.name || 'Logement non sélectionné'}
      held={held}
      heldReason={heldReason}
      topNotice={topNotice}
    >
        <Stack spacing={1.5}>
          {/* Prix hébergement */}
          <CoverageFrame coverage={covered({ coverage: quote?.accommodationCoverage })} captionPrefix={nights > 0 ? `${nights} nuit${nights > 1 ? 's' : ''}` : null}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
              {accommodationLines.length > 0 ? (
                <Button
                  size="small"
                  variant="text"
                  color="inherit"
                  aria-expanded={showNightlyBreakdown}
                  onClick={() => setShowNightlyBreakdown((prev) => !prev)}
                  endIcon={<ChevronRightIcon sx={{ transform: showNightlyBreakdown ? 'rotate(90deg)' : 'none', transition: 'transform 150ms ease-out', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />}
                  sx={{ textTransform: 'none', p: 0, minWidth: 0, color: 'text.secondary', fontWeight: 400, fontSize: 'body2.fontSize', '& .MuiButton-endIcon': { ml: 0.25 }, ...touchHitArea }}
                >
                  Prix hébergement
                </Button>
              ) : (
                <Typography variant="body2" color="text.secondary">Prix hébergement</Typography>
              )}
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 0.25 }}>
                {discountAmount > 0 && parsedTotalPrice !== null && (
                  <Typography
                    variant="caption"
                    sx={{ fontWeight: 600, textDecoration: 'line-through', color: 'text.secondary', whiteSpace: 'nowrap' }}
                  >
                    {formatCurrency(parsedTotalPrice)}
                  </Typography>
                )}
                <Typography className="coverage-amount" variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: (discountAmount > 0 || form.customPrice !== '') ? 'success.main' : 'inherit' }}>
                  {accommodationDiscountedPriceDisplay != null ? formatCurrency(accommodationDiscountedPriceDisplay) : '—'}
                </Typography>
              </Box>
            </Box>
          </CoverageFrame>

          {/* specs/pricing/tariff-recipes.md §3 rule 59 — a night no season covers is priced by default:
              the fiche says so, the operator decides. */}
          {unpricedNights.length > 0 && (
            <Typography variant="caption" role="alert" sx={{ display: 'block', color: 'warning.main', overflowWrap: 'anywhere' }}>
              {unpricedNights.length > 1 ? 'Aucune saison tarifaire ne couvre les nuits du ' : 'Aucune saison tarifaire ne couvre la nuit du '}
              {unpricedNights.map((date) => displayDate(date)).join(', ')}.
            </Typography>
          )}

          {accommodationLines.length > 0 && showNightlyBreakdown && (
            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, px: 1, py: 1, bgcolor: 'grey.50' }}>
              {accommodationLines.map((line, index) => (
                <Box key={`${line.kind}-${index}`} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1, py: 0.25 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    {line.detail ? `${line.label} · ${line.detail}` : line.label}
                  </Typography>
                  <Typography variant="caption" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{formatCurrency(Number(line.amount || 0))}</Typography>
                </Box>
              ))}
              <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, mt: 0.5, pt: 0.5, borderTop: '1px solid', borderColor: 'divider' }}>
                <Typography variant="caption" sx={{ fontWeight: 700 }}>Total</Typography>
                <Typography variant="caption" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{formatCurrency(Number(quote.accommodationDetail.total || 0))}</Typography>
              </Box>
            </Box>
          )}

          {/* specs/reservations/domain-privatization.md rule 16 — a composed stay: one line per part, struck under a negotiated price. */}
          {quote?.composition && (
            <CompositionLines composition={quote.composition} struck={form.customPrice !== '' && form.customPrice != null} onToggleExtraGuestsOffered={onToggleCompositionSurchargeOffered} />
          )}

          {hasExtraGuestSurcharge && extraGuestInBrutCount > 0 && extraGuestInBrutAmount > 0 && (
            <ExtraGuestRow
              label="Surcoût voyageurs"
              caption={extraGuestTiersLabel ? (
                `${extraGuestInBrutCount} pers. au-delà de ${includedGuests} incluses — ${extraGuestTiersLabel}`
              ) : (
                <>
                  {extraGuestInBrutCount} pers. au-delà de {includedGuests} incluses × {formatCurrency(extraGuestUnitPrice)}
                  {/* specs/pricing/tariff-recipes.md §3.6 — per-night unit: the server sends the
                      nights count (Σ of the discount ratios is applied to the amount, not shown). */}
                  {extraGuestPerNight ? `/nuit × ${nights} nuit${nights > 1 ? 's' : ''}` : ''}
                </>
              )}
              amount={extraGuestInBrutAmount}
              offered={!brutPinned && extraGuestSurchargeOffered}
              onToggleOffered={brutPinned ? null : () => onToggleExtraGuestOffered(!extraGuestSurchargeOffered)}
            />
          )}

          {extraGuestComplementCount > 0 && extraGuestComplementOriginal > 0 && (
            <ExtraGuestRow
              label={`Voyageurs ajoutés · ${extraGuestComplementCount} pers.`}
              caption={`Au-delà des ${Math.max(includedGuests, Number(platformPaidGuests))} personnes payées à la plateforme`}
              amount={extraGuestComplementOriginal}
              offered={extraGuestSurchargeOffered}
              onToggleOffered={() => onToggleExtraGuestOffered(!extraGuestSurchargeOffered)}
              chip={<ComplementChip active readOnly />}
            />
          )}

          {/* Options */}
          {optionsSelected.length > 0 && (
            <>
              <Divider />
              <SummaryGroupLabel>Options</SummaryGroupLabel>
              {mergedCleaning && (
                <Box data-testid="merged-cleaning" sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" color="text.secondary">Ménage</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
                      {composedCleaning.lines.map((line) => `${line.propertyName || '—'} ${formatCurrency(line.totalPrice)}`).join(' + ')}
                    </Typography>
                  </Box>
                  <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {formatCurrency(composedCleaning.total)}
                  </Typography>
                </Box>
              )}
              {shownOptionLines.map((so, index) => withCoverage(so, so.lineRef || index, () => {
                const opt = propertyOptions.find(o => o.id === so.optionId);
                const isCustom = Boolean(so.isCustom);
                // « Offrir » acts on a line the form holds: the mandatory forfait is never offered (rule 13), and a composed line the engine derives (a cot)
                // has no line of the form to carry the flag, so it follows its property's default (rule 17).
                const offerable = (line) => !line.mandatory && !(quote?.composition && line.propertyId != null && !(form.selectedOptions || []).some(
                  (held) => Number(held.optionId) === Number(line.optionId) && Number(held.propertyId) === Number(line.propertyId),
                ));
                const isOffered = isCustom
                  ? Boolean(so.offered)
                  : Boolean(so.offered ?? offeredOptionIds.has(Number(so.optionId)));
                // specs/options/per-property-default-options.md — a property-default option configured
                // « offered » is INCLUDED in the night rate. It is labelled « Comprise » rather than
                // « Offert », but like any offered line it shows its REAL price struck through and
                // bills 0: the guest must be able to see what the rate already covers, and what it
                // is worth. The engine tags the line `includedInRate`.
                const isIncludedInRate = !isCustom && Boolean(so.includedInRate);
                const freeUnits = Number(so.freeUnits || 0);
                const freeUnitsAmount = Number(so.freeUnitsAmount || 0);
                const total = isOffered
                  ? Number(so.originalTotalPrice ?? so.totalPrice ?? 0)
                  : Number(so.totalPrice || 0);
                // "Auto" hint = engine-derived early/late check option only. Linen options
                // carry autoOptionType for undeletability but autoEnabled=0 — they're manual
                // and must NOT display the "nuit complète" / "Xh suppl." hint.
                const isAuto = Number(opt?.autoEnabled || 0) === 1;
                let autoHint = '';
                // A composed stay's line sums properties with their own hours: their amounts below say it, one hour count would not.
                if (isAuto && !(Array.isArray(so.perProperty) && so.perProperty.length > 0)) {
                  if (so.autoFullNightApplied) autoHint = 'nuit complète';
                  else if (so.autoExtraHours > 0) autoHint = `${Number(so.autoExtraHours).toFixed(1).replace('.0', '')}h suppl.`;
                }
                // Per-item routing split (spec force-item-to-complement.md §6.2):
                //   forced → 1 row + (clickable) chip
                //   split  → 2 rows (snapshot without chip + delta with READ-ONLY chip, because
                //            the snapshot reflects encaissements that already happened — flipping
                //            them would break conservation against those payment buckets)
                //   simple → 1 row + faded "+ compl." toggle so the user can route this line.
                const split = isOffered ? { kind: 'simple', snapshot: total, delta: 0 } : getLineSplit(so, total);
                // specs/sas/force-extras-complement-on-platform.md §3 rule 1bis: on a platform reservation
                // the operator-added extras keep a clickable Complément chip so a line can be pulled
                // back out of Complément. Engine-derived auto-options (early/late check) stay forced
                // and chip-less — their routing is the algorithm's, not the operator's.
                const hideChipForPlatform = isPlatformReservation && isAuto;
                // A card option sold without its moments — the website's normal case
                // (specs/options/unscheduled-card-option.md rules 6 + 9). Same vocabulary as an unplaced
                // hourly resource below: « à planifier » is an ordinary state, not an alarm, but it
                // has to be visible or nobody knows the breakfast still has no morning. `soldUnits`
                // appears only while the planning bills something else than what the guest was
                // charged — the server decides both, the summary just shows them.
                const schedulingLabel = so.toBeScheduled ? 'à planifier' : '';
                const soldUnits = Number(so.soldUnits);
                const plannedVsSold = Number.isFinite(soldUnits) && soldUnits > 0
                  ? `planifié ${Number(so.billedUnits || 0)} · vendu ${soldUnits}`
                  : '';
                // A line whose quantity counts mornings (the server says so) reads « · 3 matins »,
                // not « ×3 », which reads as portions (specs/pricing-summary-labels rule, F13).
                const countsMornings = so.quantityUnit === 'morning';
                const quantity = Number(so.displayCount ?? so.quantity);
                const quantitySuffix = countsMornings
                  ? ` · ${quantity} matin${quantity > 1 ? 's' : ''}`
                  : (quantity > 1 ? ` ×${quantity}` : '');
                const propertySuffix = quote?.composition && so.propertyId != null && propertyNameOf(so.propertyId) ? ` — ${propertyNameOf(so.propertyId)}` : '';
                const baseLabel = `${so.title || opt?.title || '—'}${propertySuffix}${quantitySuffix}`;
                // A later sale of an article (rule 85) is a row of its own, named by its line; « Offert » is changed from « Ventes du séjour » for it.
                const baseKey = so.lineKey || (so.optionId && so.stayWide ? `stay:${so.optionId}` : null) || (so.optionId && so.propertyId != null ? `${so.propertyId}:${so.optionId}` : so.optionId) || so.customKey || `custom_${index}`;

                // Single callback unifies regular / auto / custom — the page knows which channel
                // to update; the summary just signals "the user clicked compl. on THIS line".
                const handleInComplementToggle = (next) => {
                  if (isCustom) {
                    if (typeof onToggleCustomOptionInComplement === 'function') {
                      onToggleCustomOptionInComplement(String(so.customKey || ''), next);
                    }
                    return;
                  }
                  if (typeof onToggleOptionInComplement === 'function') {
                    onToggleOptionInComplement(so.optionId, isAuto, next);
                  }
                };

                const frozen = isFrozenLine(isCustom ? 'custom' : 'option', so);
                const refunded = isOffered && isRefundedLine(isCustom ? 'custom' : 'option', so);
                const renderRow = (row) => renderRowRaw({ ...row, chip: lockChip(row.chip), withOfferedToggle: row.withOfferedToggle && !frozen && !stored && !refunded });
                const renderRowRaw = ({ label, amount, chip /* 'on'|'off'|'readonly'|null */, withOfferedToggle }) => (
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                    <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography variant="body2" color="text.secondary">
                        {label}
                      </Typography>
                      {chip === 'on' && <ComplementChip active onClick={handleInComplementToggle} />}
                      {chip === 'off' && <ComplementChip active={false} onClick={handleInComplementToggle} />}
                      {chip === 'readonly' && <ComplementChip active readOnly />}
                      {schedulingLabel && (
                        <Chip
                          size="small"
                          variant="outlined"
                          label={schedulingLabel}
                          sx={{ ml: 0.5, height: 18, fontSize: 10, color: 'text.secondary' }}
                        />
                      )}
                      {plannedVsSold && (
                        <Typography variant="caption" color="warning.main" sx={{ width: '100%' }}>
                          {plannedVsSold}
                        </Typography>
                      )}
                      {autoHint && (
                        <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic', width: '100%' }}>
                          {autoHint}
                        </Typography>
                      )}
                      {/* specs/options/option-day-evening-prices.md rules 7, 10 — the server says which moment a line used, and groups the units by price: « 2 × 12,00 € · 1 × 18,00 € ». */}
                      {Array.isArray(so.priceDetail) && so.priceDetail.length > 0 && (
                        <Typography variant="caption" color="text.secondary" data-testid="price-detail" sx={{ width: '100%', overflowWrap: 'anywhere' }}>
                          {so.priceDetail.map((part) => `${part.count} × ${formatCurrency(Number(part.unitPrice || 0))}`).join(' · ')}
                        </Typography>
                      )}
                      {so.priceMoment && (
                        <Typography variant="caption" color="text.secondary" data-testid="price-moment" sx={{ width: '100%' }}>
                          {so.priceMoment}
                        </Typography>
                      )}
                      {/* specs/reservations/composed-stay-solo-parity.md rule 11 — the stay's early arrival / late departure is the sum of each property's own: « Granja 111,33 € · Estiva 59,67 € ». */}
                      {Array.isArray(so.perProperty) && so.perProperty.length > 0 && (
                        <Typography variant="caption" color="text.secondary" data-testid="timed-per-property" sx={{ width: '100%', overflowWrap: 'anywhere' }}>
                          {so.perProperty.map((part) => `${part.propertyName} ${formatCurrency(Number(part.amount || 0))}`).join(' · ')}
                        </Typography>
                      )}
                      {isIncludedInRate && (
                        <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic', width: '100%' }}>
                          incluse dans le tarif
                        </Typography>
                      )}
                      {/* specs/pricing/tariff-recipes.md §3.9 rule 52bis — the first N units are covered
                          by the rate: say how many here, what they are worth in the amount column. */}
                      {freeUnits > 0 && (
                        <Typography variant="caption" color="text.secondary" sx={{ width: '100%' }}>
                          dont {freeUnits} inclus dans le tarif
                        </Typography>
                      )}
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      {(stored || refunded) && isOffered && (
                        <Typography variant="caption" sx={{ fontWeight: 600, color: 'success.main' }}>
                          {isIncludedInRate ? 'Comprise' : `✓ Offert${refunded ? REFUNDED_SUFFIX : ''}`}
                        </Typography>
                      )}
                      {withOfferedToggle && (
                        <OfferButton
                          offered={isOffered}
                          label={isIncludedInRate ? 'Comprise' : null}
                          disabled={held}
                          onClick={() => {
                            if (isCustom) {
                              const targetKey = String(so.customKey || '');
                              if (!targetKey) return;
                              onToggleCustomOptionOffered(targetKey, !isOffered);
                              return;
                            }
                            if (so.stayWide) onToggleOptionOffered(so.optionId, !isOffered, 'stay');
                            else if (so.propertyId != null) onToggleOptionOffered(so.optionId, !isOffered, so.propertyId);
                            else onToggleOptionOffered(so.optionId, !isOffered);
                          }}
                        />
                      )}
                      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                        {/* specs/options/welcome-pack-auto-options.md §6 — what the rate covers reads in the
                            amount column, greyed and smaller, right above the 0,00 € it explains. */}
                        {freeUnits > 0 && freeUnitsAmount > 0 && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ textDecoration: 'line-through', whiteSpace: 'nowrap', lineHeight: 1.2 }}
                          >
                            {formatCurrency(freeUnitsAmount)}
                          </Typography>
                        )}
                        <OfferedAmount amount={amount} offered={isOffered} />
                      </Box>
                    </Box>
                  </Box>
                );

                // The chip is hidden only for engine-forced auto-options on a platform reservation
                // (`hideChipForPlatform`); operator-added extras keep it so the routing is editable.
                if (split.kind === 'forced') {
                  return (
                    <Box key={baseKey}>
                      {renderRow({ label: baseLabel, amount: split.delta, chip: hideChipForPlatform ? null : 'on', withOfferedToggle: !so.lineKey && offerable(so) })}
                    </Box>
                  );
                }
                if (split.kind === 'split') {
                  return (
                    <Stack key={baseKey} spacing={0.5}>
                      {renderRow({ label: baseLabel, amount: split.snapshot, chip: null, withOfferedToggle: !so.lineKey && offerable(so) })}
                      {renderRow({ label: baseLabel, amount: split.delta, chip: hideChipForPlatform ? null : 'readonly', withOfferedToggle: false })}
                    </Stack>
                  );
                }
                return (
                  <Box key={baseKey}>
                    {renderRow({ label: baseLabel, amount: total, chip: (isOffered || hideChipForPlatform) ? null : 'off', withOfferedToggle: !so.lineKey && offerable(so) })}
                  </Box>
                );
              }))}
            </>
          )}

          {/* Ressources */}
          {resourcesSelected.length > 0 && (
            <>
              <Divider />
              <SummaryGroupLabel>Ressources</SummaryGroupLabel>
              {resourcesSelected.map((sr, index) => withCoverage(sr, sr.lineRef || index, () => {
                const res = availableResources.find(r => r.id === sr.resourceId);
                const isOffered = Boolean(sr.offered);
                const total = Number(sr.totalPrice || 0);
                const originalTotal = Number(sr.originalTotalPrice ?? total ?? 0);
                // specs/plugins/plugins-phase-3c-hourly-resources.md rule 4 — hours for `per_hour` only.
                const isPerHour = (sr.priceType || res?.priceType) === 'per_hour';
                const hasFreeFirstHour = isPerHour && Number(res?.freeMinutes || 0) >= 60;
                const displayedOriginalTotal = isOffered ? originalTotal : total;
                const resourceHint = hasFreeFirstHour ? '1ère heure offerte' : '';
                // What a plugin says under the line, worded by the server (rule 23): « À planifier »,
                // « 1 h / 3 h planifiées » for the hours of a bath not all placed yet.
                const schedulingLabel = sr.detail || '';
                const split = isOffered
                  ? { kind: 'simple', snapshot: displayedOriginalTotal, delta: 0 }
                  : getLineSplit(sr, total);
                const baseLabel = `${sr.name || res?.name || '—'}${Number(sr.quantity) > 1 ? ` ×${sr.quantity}${isPerHour ? 'h' : ''}` : ''}`;

                const handleInComplementToggle = (next) => {
                  if (typeof onToggleResourceInComplement === 'function') {
                    onToggleResourceInComplement(sr.resourceId, next);
                  }
                };

                const frozen = isFrozenLine('resource', sr);
                const refunded = isOffered && isRefundedLine('resource', sr);
                const renderRow = (row) => renderRowRaw({ ...row, chip: lockChip(row.chip), withOfferedToggle: row.withOfferedToggle && !frozen && !stored && !refunded });
                const renderRowRaw = ({ amount, chip /* 'on'|'off'|'readonly'|null */, withOfferedToggle }) => (
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography variant="body2" color="text.secondary">
                        {baseLabel}
                      </Typography>
                      {chip === 'on' && <ComplementChip active onClick={handleInComplementToggle} />}
                      {chip === 'off' && <ComplementChip active={false} onClick={handleInComplementToggle} />}
                      {chip === 'readonly' && <ComplementChip active readOnly />}
                      {schedulingLabel && (
                        <Chip
                          size="small"
                          variant="outlined"
                          label={schedulingLabel}
                          sx={{ ml: 0.5, height: 18, fontSize: 10, color: 'text.secondary' }}
                        />
                      )}
                      {resourceHint && (
                        <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic', width: '100%' }}>
                          {resourceHint}
                        </Typography>
                      )}
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      {(stored || refunded) && isOffered && (
                        <Typography variant="caption" sx={{ fontWeight: 600, color: 'success.main' }}>{`✓ Offert${refunded ? REFUNDED_SUFFIX : ''}`}</Typography>
                      )}
                      {withOfferedToggle && (
                        <OfferButton offered={isOffered} onClick={() => onToggleResourceOffered(sr.resourceId, !isOffered)} disabled={held} />
                      )}
                      <OfferedAmount amount={amount} offered={isOffered} />
                    </Box>
                  </Box>
                );

                // Resources have no engine-derived "auto" variant, so the Complément chip is always
                // editable — including on platform reservations (specs/sas/force-extras-complement-on-platform.md
                // §3 rule 1bis): the operator can pull a resource back out of Complément.
                if (split.kind === 'forced') {
                  return <Box key={sr.lineKey || sr.resourceId}>{renderRow({ amount: split.delta, chip: 'on', withOfferedToggle: !sr.lineKey })}</Box>;
                }
                if (split.kind === 'split') {
                  return (
                    <Stack key={sr.lineKey || sr.resourceId} spacing={0.5}>
                      {renderRow({ amount: split.snapshot, chip: null, withOfferedToggle: !sr.lineKey })}
                      {renderRow({ amount: split.delta, chip: 'readonly', withOfferedToggle: false })}
                    </Stack>
                  );
                }
                return <Box key={sr.lineKey || sr.resourceId}>{renderRow({ amount: displayedOriginalTotal, chip: isOffered ? null : 'off', withOfferedToggle: !sr.lineKey })}</Box>;
              }))}
            </>
          )}

          {/* Taxe de séjour */}
          <>
            <Divider />
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                <Box>
                  <Box sx={{ display: 'flex', alignItems: 'center' }}>
                    <Typography variant="body2" color="text.secondary">Taxe de séjour</Typography>
                    {/* specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-11 — a tax the
                        guest has paid, or one already declared, is frozen; this button forces a live
                        recompute (then Save persists it). */}
                    {!stored && isTouristTaxFrozen && onRefreshTouristTax && (
                      <Tooltip title="Recalculer la taxe de séjour (figée — déjà encaissée ou déclarée)">
                        <span>
                          <IconButton size="small" onClick={onRefreshTouristTax} disabled={held} aria-label="Recalculer la taxe de séjour" sx={{ ml: 0.25, p: 0.25 }}>
                            <SyncIcon sx={{ fontSize: 16 }} />
                          </IconButton>
                        </span>
                      </Tooltip>
                    )}
                    {/* Manual routing to Complément (spec force-item-to-complement.md §6.2).
                        Two render paths:
                          - `collectedOnArrival = true` (engine auto-routes — non-direct platform
                            that doesn't collect the tax): the chip is shown read-only as a hint
                            that the tax is in Complément. The user can't toggle this — the
                            routing is determined by the platform's `collectsTouristTax` setting.
                          - otherwise (direct or platform-collect): the chip is clickable,
                            mirrors the Switch in FinanceSection.
                        Hidden when the tax is offered (no money to route). */}
                    {!isTouristTaxOffered && Number(touristTaxTotal) > 0 && (stored ? (
                      (isTouristTaxCollectedOnArrival || quote?.touristTaxInComplement) && <ComplementChip active readOnly />
                    ) : (
                      isTouristTaxCollectedOnArrival ? (
                        <ComplementChip active readOnly />
                      ) : (
                        <ComplementChip
                          active={Boolean(quote?.touristTaxInComplement)}
                          onClick={onToggleTouristTaxInComplement}
                          readOnly={Boolean(touristTaxInComplementLocked)}
                        />
                      )
                    ))}
                    {/* Case 2 — the platform collects + remits the tax to the commune. NOT « offert »
                        (it isn't free) : a short « Plateforme » tag says it's handled platform-side. */}
                    {isTouristTaxOffered && (
                      <Chip
                        size="small"
                        label="Plateforme"
                        sx={{ ml: 0.5, height: 18, fontSize: 10, fontWeight: 600, color: 'info.main', borderColor: 'info.main', bgcolor: 'transparent', '& .MuiChip-label': { px: 0.75 } }}
                        variant="outlined"
                      />
                    )}
                  </Box>
                  {!stored && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Button
                        size="small"
                        variant="text"
                        onClick={() => setShowTouristTaxDetail((prev) => !prev)}
                        sx={{ textTransform: 'none', p: 0, minWidth: 0, fontSize: 12, ...touchHitArea }}
                      >
                        {showTouristTaxDetail ? 'Masquer détail' : 'Afficher détail'}
                      </Button>
                    </Box>
                  )}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  {/* Case 2 (platform collects AND remits to the commune): struck through, beside the
                      « Plateforme » tag (specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 13).
                      This revises per-platform-tourist-tax-three-way.md, which printed it plain because
                      « it isn't offert » — true, but the strike does not say FREE, it says NOT OURS:
                      the amount enters neither what we collect nor our books. It is here to be read. */}
                  <Typography
                    variant="body2"
                    sx={{
                      fontWeight: 600,
                      whiteSpace: 'nowrap',
                      ...(isTouristTaxOffered ? { textDecoration: 'line-through', color: 'text.secondary' } : {}),
                    }}
                  >
                    {formatCurrency(touristTaxDisplayedAmount)}
                  </Typography>
                </Box>
              </Box>

              {showTouristTaxDetail && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">
                    {touristTaxLabel || 'Calculée automatiquement selon le mode du logement'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Base: {formatCurrency(touristTaxUnitAmount)} x {touristTaxAdultsCount} adulte{touristTaxAdultsCount > 1 ? 's' : ''} x {touristTaxNights} nuit{touristTaxNights > 1 ? 's' : ''}
                  </Typography>
                  {/* specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 12 — say when the amount
                      was pinned, so the operator knows the caption above describes what was actually
                      charged and not today's tariff. */}
                  {isTouristTaxFrozen && touristTaxFrozenAt && (
                    <Typography variant="caption" color="text.secondary">
                      Figée le {String(touristTaxFrozenAt).slice(0, 10).split('-').reverse().join('/')}
                    </Typography>
                  )}
                  {/* specs/tourist-tax/tourist-tax-included-services-deduction.md rule 13 — the services sold
                      inside the night rate are not the dry night: their reference value leaves the
                      declared base. */}
                  {touristTaxIncludedDeduction > 0 && (
                    <Typography variant="caption" color="text.secondary">
                      Base : {formatCurrency(touristTaxBaseBeforeDeduction)} − {formatCurrency(touristTaxIncludedDeduction)} de prestations comprises
                    </Typography>
                  )}
                </Box>
              )}

              {/* specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 16 — a brut that does not
                  cover the extras billed beside it cannot yield an accommodation: the base is floored
                  at 0, and saying so beats declaring a silent zero to the commune. */}
              {touristTaxBrutInconsistent && (
                <Typography variant="caption" sx={{ display: 'block', color: 'error.main' }}>
                  Le brut plateforme ne couvre pas les extras facturés — la taxe est calculée sur une assiette nulle.
                </Typography>
              )}

              {/* specs/tourist-tax/per-platform-tourist-tax-three-way.md — three cases, three captions:
                  - offered (case 2): the platform collects AND remits to the commune → struck-through, absent from our books.
                  - reversed (case 1): the platform collects then reverses it to us → CHARGED in the balance, we declare it.
                  - on-arrival (case 3): we collect it at check-in → charged in the complement. */}
              {isTouristTaxOffered && (
                <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', fontStyle: 'italic' }}>
                  Collectée et reversée à la commune par la plateforme
                </Typography>
              )}
              {!isTouristTaxOffered && Boolean(quote?.touristTaxReversedByPlatform) && (
                <Typography variant="caption" sx={{ display: 'block', color: 'warning.main', fontStyle: 'italic' }}>
                  Collectée par la plateforme puis reversée — incluse dans le solde, à déclarer (Suivi taxe de séjour)
                </Typography>
              )}
              {!isTouristTaxOffered && isTouristTaxCollectedOnArrival && (
                <Typography variant="caption" sx={{ display: 'block', color: 'warning.main', fontStyle: 'italic' }}>
                  À collecter à l'arrivée (incluse dans le complément)
                </Typography>
              )}
              {/* specs/tourist-tax/platform-added-guests-tourist-tax.md rule 14 — never offered: a debt to the commune. */}
              {touristTaxAddedGuestsAmount > 0 && (
                <ExtraGuestRow
                  label="Complément de taxe de séjour"
                  caption={isTouristTaxOffered ? 'Voyageurs ajoutés, à régler sur place' : 'Comprise dans la taxe ci-dessus'}
                  amount={touristTaxAddedGuestsAmount}
                  chip={<ComplementChip active readOnly />}
                />
              )}
            </Box>
          </>

          {/* TVA — « Total HT » then one line per rate with its base (specs/pricing/pricing-components.md §3 rule 15);
              no « Total TVA » line. */}
          <Divider />
          {vatMention ? (
            <Typography variant="caption" color="text.secondary" data-testid="vat-mention">{vatMention}</Typography>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="caption" color="text.secondary">Total HT</Typography>
                <Typography variant="caption" sx={{ fontWeight: 500 }}>{formatCurrency(totalNetPrice)}</Typography>
              </Box>
              {vatByRate.map((row) => (
                <Box
                  key={row.rate}
                  data-testid="vat-rate-line"
                  sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1 }}
                >
                  <Typography variant="caption" color="text.secondary">
                    {row.label}
                    <Box component="span" sx={{ opacity: 0.8 }}>{` sur ${formatCurrency(row.base)}`}</Box>
                  </Typography>
                  <Typography variant="caption" sx={{ fontWeight: 500, whiteSpace: 'nowrap' }}>{formatCurrency(row.vat)}</Typography>
                </Box>
              ))}
            </Box>
          )}

          {/* Total du séjour — running-subtotal cascade (specs/platform-offered-tax-passthrough-and-
              cascade.md). « Total du séjour » = the gross (hébergement + toutes options/ressources +
              taxe). Then for a platform we deduct what we don't keep (taxe gérée plateforme + extras
              perçus sur place) to land on « Montant soumis à commission », minus the commission =
              « Versement plateforme », plus the on-site compléments = « Total perçu sur le séjour ». */}
          <Divider />
          {(() => {
            const acompteComm = Number(quote?.acompteCommissionAmount || 0);
            const soldeComm = Number(quote?.platformCommissionAmount || 0);
            const totalComm = Number(quote?.totalPlatformCommission || 0);
            const netReceived = quote?.platformNetReceivedAmount;
            const hasCommission = totalComm > 0;
            // specs/design-system/ui-review-2026-10-19-operations.md rule 32 — the cascade's figures come shaped by the
            // server (`quote.summaryCascade`): « Total du séjour » is the headline's gross, the platform's
            // withheld tax and the on-site total are its own deductions. The panel only prints them.
            const cascade = quote?.summaryCascade || {};
            const grossTotal = Number(cascade.grossTotal || 0);
            const offeredTax = Number(cascade.offeredTaxDeduction || 0);
            const onSiteTotal = Number(cascade.onSiteTotal || 0);
            const complement = Number(quote?.complementAmount || 0);
            const endOfStay = Number(quote?.endOfStayComplementTotal || 0);
            const midStayNotes = Number(quote?.midStaySettledTotal || 0);
            // specs/sas/complement-buckets-by-moment.md §3 rule 1 — the server files each amount under the
            // moment it is collected; the panel only prints.
            const split = quote?.complementSplit || { arrival: complement, duringStay: midStayNotes, endOfStay };
            const montantSoumis = Number(cascade.commissionBase || 0);
            const versement = netReceived != null ? Number(netReceived) : montantSoumis;
            // specs/payments/reservation-refunds.md §3.3 rule 17 — money given back to the guest is the last
            // deduction of the cascade: everything above still shows what was sold and collected.
            const refundsTotal = Number(quote?.refundsTotal || 0);
            // specs/sas/arrival-payment-detail-and-adjustment.md rule 21 — le client a réglé le paiement
            // unique de l'arrivée pour moins (réduction accordée sur l'hébergement) ou pour plus
            // (pourboire) que la somme de ses seaux. Le serveur l'a déjà répercuté sur
            // `sejourNetTotal` ; ici on ne fait qu'imprimer la ligne qui l'explique.
            const arrivalReduction = Number(quote?.arrivalPaymentReduction || 0);
            const arrivalTip = Number(quote?.arrivalPaymentTip || 0);
            const totalPercu = Number(quote?.sejourNetTotal || 0);
            // The cascade flow (deductions → versement → +complément) only makes sense for a platform
            // reservation. Direct keeps a single « Total du séjour » + a complément line if any.
            const row = (label, value, opts = {}) => <SummaryRow label={label} amount={value} {...opts} />;
            return (
              <>
                {/* specs/devis/devis-discount-line.md rule 10 — the stay discount line, words and figure from the quote, immediately before the total. */}
                {quote?.stayDiscount && row(quote.stayDiscount.displayLabel, quote.stayDiscount.amount, { sign: '− ', color: 'success.main' })}
                {row('Total du séjour', grossTotal, { strong: true, color: 'primary.main', pt: true })}
                {isPlatformReservation ? (
                  <>
                    {offeredTax > 0 && row('Taxe de séjour (plateforme)', offeredTax, { sign: '− ', color: 'warning.main' })}
                    {onSiteTotal > 0 && row('Compléments (perçus sur place)', onSiteTotal, { sign: '− ', color: 'warning.main' })}
                    {(offeredTax > 0 || onSiteTotal > 0) && row('Montant soumis à commission', montantSoumis, { strong: true })}
                    {hasCommission && acompteComm > 0 && row('Commission acompte', acompteComm, { sign: '− ', color: 'warning.main' })}
                    {hasCommission && soldeComm > 0 && row('Commission solde', soldeComm, { sign: '− ', color: 'warning.main' })}
                    {(hasCommission || onSiteTotal > 0) && row('Versement plateforme', versement, { strong: true })}
                    {split.arrival > 0 && row(`${COMPLEMENT_LABELS.arrival} (perçu sur place)`, split.arrival, { sign: '+ ', color: 'success.main' })}
                    {split.duringStay > 0 && row(COMPLEMENT_LABELS.duringStay, split.duringStay, { sign: '+ ', color: 'success.main' })}
                    {split.endOfStay > 0 && row(COMPLEMENT_LABELS.endOfStay, split.endOfStay, { sign: '+ ', color: 'success.main' })}
                    {refundsTotal > 0 && row('Remboursements', refundsTotal, { sign: '− ', color: 'error.main' })}
                    {arrivalReduction > 0 && row('Réduction accordée', arrivalReduction, { sign: '− ', color: 'warning.main' })}
                    {arrivalTip > 0 && row('Pourboire', arrivalTip, { sign: '+ ', color: 'success.main' })}
                    {row('Total perçu sur le séjour', totalPercu, { strong: true, color: 'primary.main' })}
                    {form.complementPaid && split.arrival > 0 && paidBadge(['complement', 'checkoutComplement'], 'Complément payé')}
                  </>
                ) : (
                  <>
                    {/* specs/sas/complement-buckets-by-moment.md — one line per MOMENT of collection. The
                        server has already moved an unsettled arrival complement into `endOfStay`, so
                        there is no « deferred » wording to apply here: the amount is simply on the
                        line that says when it is taken. */}
                    {split.arrival > 0 && (
                      <>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography variant="body2" sx={{ color: form.complementPaid ? 'text.secondary' : 'error.main', fontWeight: form.complementPaid ? 400 : 600 }}>
                            {COMPLEMENT_BREAKDOWN_LABELS.arrival}
                          </Typography>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatCurrency(split.arrival)}</Typography>
                        </Box>
                        {form.complementPaid && paidBadge(['complement', 'checkoutComplement'], 'Complément payé')}
                      </>
                    )}
                    {split.duringStay > 0 && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary">{COMPLEMENT_BREAKDOWN_LABELS.duringStay}</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatCurrency(split.duringStay)}</Typography>
                      </Box>
                    )}
                    {split.endOfStay > 0 && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" sx={{ color: form.endOfStayComplementPaid ? 'text.secondary' : 'error.main', fontWeight: form.endOfStayComplementPaid ? 400 : 600 }}>
                          {COMPLEMENT_BREAKDOWN_LABELS.endOfStay}
                        </Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatCurrency(split.endOfStay)}</Typography>
                      </Box>
                    )}
                    {/* Direct: no cascade to print, so the « total perçu » line only appears once a
                        refund makes it differ from the gross above. */}
                    {refundsTotal > 0 && row('Remboursements', refundsTotal, { sign: '− ', color: 'error.main' })}
                    {arrivalReduction > 0 && row('Réduction accordée', arrivalReduction, { sign: '− ', color: 'warning.main' })}
                    {arrivalTip > 0 && row('Pourboire', arrivalTip, { sign: '+ ', color: 'success.main' })}
                    {(refundsTotal > 0 || arrivalReduction > 0 || arrivalTip > 0)
                      && row('Total perçu sur le séjour', totalPercu, { strong: true, color: 'primary.main' })}
                  </>
                )}
              </>
            );
          })()}

          {ledger ? (
            // Below lg the sticky bar already names « Reste à percevoir » beside « Encaisser » (declutter rule 26).
            !wide && collect && ledger.closing.amount != null ? null : (
            <Box data-testid="summary-closing" sx={{ position: { lg: 'sticky' }, bottom: { lg: 0 }, zIndex: { lg: 1 }, bgcolor: 'background.paper', display: 'flex', flexDirection: 'column', gap: 1.5, pb: 0.5 }}>
              <Divider />
              <Box data-testid="summary-due" sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, color: ledger.closing.tone === 'done' ? 'success.text' : ledger.closing.tone === 'muted' ? 'text.secondary' : 'text.primary' }}>{ledger.closing.label}</Typography>
                {ledger.closing.amount != null && (
                  <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(ledger.closing.amount)}</Typography>
                )}
              </Box>
              {collect && wide && (
                <Button variant="contained" fullWidth disabled={held} onClick={collect.onClick} sx={{ minHeight: 44, borderRadius: 999, textTransform: 'none', whiteSpace: 'normal' }}>
                  {collect.label}
                </Button>
              )}
            </Box>
            )
          ) : (
            <>
            {coverageOn && <PaymentCoverageChips payments={quote?.payments || []} />}

            {/* Acompte — when `depositDisabled` is on (per-reservation opt-out, see
                specs/payments/disable-deposit-per-reservation.md), the row stays so the operator can
                see the deposit was considered and explicitly removed, but the amount + due
                date + "payé" chip are replaced by a single muted "Désactivé" line so the
                summary stays consistent with FinanceSection. */}
            {!singlePaymentOffer && (
            <>
            <Divider />
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {isPlatformReservation ? 'Montant acompte payé par le client' : 'Acompte'}
              </Typography>
              {form.depositDisabled ? (
                <Typography variant="body2" sx={{ fontStyle: 'italic', color: 'text.disabled' }}>
                  Désactivé (ajouté au solde)
                </Typography>
              ) : (
                // specs/platforms/platform-per-echeance-commission.md — the stored acompte is the GROSS the guest
                // pays; the label says so, and the per-échéance commission + net « Versement plateforme »
                // are already broken out in the cascade above. Showing the gross here avoids the confusion
                // of a « payé par le client » figure that had the commission silently subtracted.
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatCurrency(Number(form.depositAmount || 0))}</Typography>
              )}
            </Box>
            {!form.depositDisabled && form.depositDueDate && (
              <Typography variant="caption" color="text.secondary">
                À payer jusqu'au : {displayDate(form.depositDueDate)}
              </Typography>
            )}
            {!form.depositDisabled && form.depositPaid && paidBadge('deposit', 'Acompte payé')}
            </>
            )}

            {/* Solde — when `depositDisabled` is on, the displayed amount is the SUM of the
                two form fields so the operator sees the consolidated total immediately on
                toggle, without waiting for the live recompute round-trip. After save and after
                every subsequent recompute, `form.depositAmount` is 0 and `form.balanceAmount`
                already holds the full pre-arrival total, so the sum stays the right number
                (0 + total = total). Defensive against the transient window where the click has
                flipped the flag but the recomputed quote hasn't landed yet. See
                specs/payments/disable-deposit-per-reservation.md §6. */}
            <Divider />
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {isPlatformReservation ? 'Montant solde payé par le client' : singlePaymentOffer ? 'Paiement en une fois' : 'Solde'}
              </Typography>
              {/* specs/platforms/platform-per-echeance-commission.md — the stored solde is the GROSS the guest pays;
                  the commission + net « Versement plateforme » are in the cascade above. */}
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {formatCurrency(form.depositDisabled
                  ? (Number(form.depositAmount || 0) + Number(form.balanceAmount || 0))
                  : Number(form.balanceAmount || 0))}
              </Typography>
            </Box>
            {form.balanceDueDate && (
              <Typography variant="caption" color="text.secondary">
                À payer jusqu'au : {displayDate(form.balanceDueDate)}
              </Typography>
            )}
            {form.balancePaid && paidBadge('balance', 'Solde payé')}

            {/* Caution */}
            <Divider />
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">Caution</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatCurrency(form.cautionAmount)}</Typography>
            </Box>
            {form.cautionReceived && (
              <StatusBadge status="success" label="Caution reçue" />
            )}
            {form.cautionReturned && (
              <StatusBadge status="info" label="Caution restituée" />
            )}
            </>
          )}
        </Stack>
    </SummaryCard>
  );
}
