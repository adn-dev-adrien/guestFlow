/**
 * The price calculation endpoint (calculatePrice) and the notices, statements and reviews it shapes.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const financePort = require('../ports/finance');
const db = require('../../../database');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const { lineInputRefusal } = require('../../catalogue/utils/lineInputBounds');
const { stayShapeRefusal } = require('../utils/stayInputShape');
const { positiveId } = require('../../../shared/bodyText');
const { midStayQuoteInputs, scheduleQuoteInputs, resolvePlatformTakesDeposit, resolvePlatformPayoutDueDays, frozenTouristTaxInputs } = require('../utils/reservationQuoteContext');
const { resolvePlatformPaidGuests, resolvePlatformPaidAdults, resolvePlatformPaidOccupants } = require('../../../shared/platformPaidGuests');
const { validateStayFinance, financeErrorBody } = require('../../pricing/utils/financeValidation');
const { stayDiscountOf } = require('../../pricing/utils/stayDiscountInput');
const { stayDatesRefusal, stayDatesRefusalBody, stayItemDatesRefusal } = require('../../../shared/stayDates');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { isNamedChannel } = require('../../catalogue/utils/saleChannel');
const { platformDisplayName } = require('../../../shared/attributionChannel');
const platformsModel = require('../ports/calendar');
const { settleStatementOptions } = require('../utils/platformStatementOptions');
const { statementReadout } = require('../utils/platformStatementReadout');
const { touristTaxGapOf } = require('../../pricing/utils/pricing/storedSaleFigures');
const commissionBookingSentence = (...args) => financePort.commissionBookingSentence(...args);
const { judgeStayRules, quoteWithJudgement, stayMovement } = require('../utils/stayRuleJudgement');
const { extraLineKey, sasDetailAmount, sasDetailAmountAuto } = require('../../pricing/utils/midStayExtras');
const reservationsModel = require('../models/reservationsModel');
const bookingLinesModel = require('../models/bookingLinesModel');
const quotePostProcessors = require('../../catalogue/utils/quotePostProcessors');
const { bookingDayOf } = require('../../settings/utils/vatRegime');
const staySeams = require('../utils/staySeams');
const { composes: composesStay } = require('../../catalogue/utils/stayComposers');
const { toCentsStrict } = require('../../../shared/money');
const reservationsControllerModel = require('../models/reservationsControllerModel');
const { isReceptionOnly, userHasRole, ADMIN } = require('../../settings/constants/roles');
const { fixedDiscountEuros } = require('../../pricing/utils/pricing/discounts');
const { isDevisExpired } = require('../../pricing/utils/devisValidity');
const { sanitiseGapKeys, overrideAfterOfferedGaps } = require('../utils/offeredGaps');
const { sanitiseEndOfStayKeys, withEndOfStayOffers, endOfStayCollected } = require('../utils/endOfStayOffers');
const { reconcileEndOfStayLines } = require('../utils/endOfStayAdjustment');
const { keepRealLines } = require('../utils/departureSasPlan');
const { parseDetailLines } = require('../models/reservationsModelShared');
const { withAddedGuestsRemoved, flagAddedGuestLines, addedGuestsRemovalOf } = require('../utils/addedGuestsOffer');

// §3.5 rule 15 — the stored stay with the basis of its complement's gap lines, which names the people a stay with no sold party holds.
const withGapBasis = (row, id) => (row ? { ...row, complementGapBasis: (model.getByIdWithDetails(id) || {}).complementGapBasis } : row);
const { buildLiveCheckoutComplement, liveEndOfStayLines, arrivalOverrideFromTyped } = require('../utils/checkoutComplement');
const { splitComplementBuckets } = require('../utils/complementBuckets');
const { platformPriceCheck } = require('../../pricing/utils/platformPriceCheck');
const { touristTaxStale, platformCommissionOdd } = require('../../pricing/utils/fichePricingNotices');
const { attachLiveCoverage } = require('../utils/storedSummary');
const { accommodationDetailOf } = require('../../pricing/utils/accommodationDetail');
const { vatByRateOf } = require('../../pricing/utils/vatRecap');
const propertiesModel = require('../../catalogue/models/propertiesModel');
const { getDefaultModel: getTariffJournal } = require('../../pricing/models/tariffChangeJournalModel');
const { evaluateLedgerEdit } = require('../utils/ledgerAmountEdit');
const { taxInComplementLockedReason } = require('../../pricing/utils/touristTaxFreeze');
const { buildManualPriceReview } = require('../utils/manualPriceReview');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { isGeneralDepositOff, areQuoteInstallmentsEnabled } = require('../../settings/utils/directPaymentPolicy');
const { devisPaymentOffer } = require('../../pricing/utils/quoteInstallmentOffer');
const model = reservationsModel;
const { carryStoredCustomContribs, numberedCustomLinesOf, previewRoutedLines, storedPaymentFlagsOf } = require('./reservationsMidStayWindow');
const { alertsForQuote, depositDisabledLockedReasonOf, depositDisabledOf, gateInsurance, guestCapacityBreachOf, ledgerFor, lineFactsForSave, sameStayAsSold, stayStartedNow } = require('./reservationsSupport');
const { liveOverpayment } = require('./reservationsOverpayment');

function soldePaidBeforeAcompte(reservationId) {
  const row = reservationId > 0 ? model.getRow(reservationId) : null;
  return Boolean(row) && Number(row.balancePaid || 0) === 1 && Number(row.depositPaid || 0) !== 1;
}
// An expired devis is re-quoted at the current tariffs, so its stored lines must NOT lock the preview
// (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 14). Unknown id → treated as expired: nothing to
// replay anyway.
function isDevisPricingExpired(devisId) {
  const row = reservationsControllerModel.findReservationsByIdAndKind(db, devisId);
  if (!row) return true;
  return isDevisExpired(row.validUntil, getTodayIsoDate());
}
// The warnings of the pricing summary (`fichePricingNotices`): the commission entered against what the
// platform is configured at, and a tourist tax the engine no longer prices as the fiche stored it.
function pricingNoticesOf({ quote, body, storedRow }) {
  const notices = [];
  const stale = touristTaxStale({ quote, storedRow });
  if (stale) notices.push(stale);
  const platform = String(body.platform || '');
  if (platform && platform.toLowerCase() !== 'direct') {
    const configured = reservationsControllerModel.findPlatforms(db, platform) || {};
    const odd = platformCommissionOdd({
      commission: Number(body.platformCommissionAmount || 0) + Number(body.acompteCommissionAmount || 0),
      gross: quote.platformGrossAmount || quote.totalStayPrice,
      platformLabel: configured.name || platform,
      configuredPercent: configured.commissionPercent,
    });
    if (odd) notices.push(odd);
  }
  return notices;
}
// specs/payments/reservation-payment-ledger.md rules 58-63 — whether a platform stay was sold far from the
// « Prix plateformes » grid of its channel. `null` for everything the check does not judge.
// specs/platforms/platform-host-statement-and-commission-vat.md rule 5 — the box of the statement, named by the platform's mode; none where we collect the tax.
const STATEMENT_BOX = {
  platform: {
    label: 'Taxe de séjour retenue par la plateforme',
    helper: 'Informatif : la plateforme la reverse à la commune, elle n’entre dans aucun prix.',
  },
  platform_reversed: {
    label: 'Taxe de séjour versée avec le virement',
    helper: 'Celle de GuestFlow reste la taxe déclarée ; l’écart avec ce montant va dans le logement.',
  },
};
// Rules 7, 10-12 — what the « Paiement plateforme » block says about the statement typed on the fiche, worded by the server; `null` for a direct stay.
function platformStatementOf({ body, quote, statementOptions, storedRow = null }) {
  if (!isNamedChannel(body.platform)) return null;
  const figures = {
    platformGrossAmount: body.platformGrossAmount,
    platformOptionsAmount: body.platformOptionsAmount,
    platformTouristTaxAmount: body.platformTouristTaxAmount,
    platformPayoutAmount: body.platformPayoutAmount,
    platformCommissionAmount: body.platformCommissionAmount,
    acompteCommissionAmount: body.acompteCommissionAmount,
  };
  const row = platformsModel.findForStay(body.platform);
  const mode = platformsModel.getTouristTaxCollection(body.platform);
  return {
    mode,
    box: STATEMENT_BOX[mode] ? { mode, ...STATEMENT_BOX[mode] } : null,
    ...statementReadout({
      figures,
      mode,
      touristTaxGap: touristTaxGapOf(quote),
      boxBooked: !(quote.touristTaxFrozen && Number(quote.touristTaxTotal || 0) === 0),
      commissionBooking: commissionBookingSentence({
        db,
        platformRow: row,
        commission: Number(body.platformCommissionAmount || 0) + Number(body.acompteCommissionAmount || 0),
        stay: storedRow || { newSale: true, startDate: body.startDate },
      }),
      platformLabel: platformDisplayName(row ? row.name : body.platform),
      commissionPercent: row ? row.commissionPercent : 0,
      adjustmentNotes: statementOptions.notes,
      adjustmentRefusal: statementOptions.refusal,
    }),
    optionAdjustment: statementOptions.applied ? { sentence: statementOptions.notes.join(' ') } : null,
  };
}
function platformPriceCheckOf({ quote, body, propertyId, storedRow, devisId, nightsReplayed, bookingDate }) {
  return platformPriceCheck({
    quote,
    stay: {
      kind: storedRow ? storedRow.kind : (devisId > 0 ? 'devis' : 'reservation'),
      startDate: body.startDate,
      endDate: body.endDate,
      platform: body.platform,
      propertyId,
    },
    nightsReplayed,
    today: getTodayIsoDate(),
    loadContext: () => ({
      rules: reservationsControllerModel.listPricingRulesByPropertyId(db, propertyId),
      property: reservationsControllerModel.findPropertiesExtraGuestPriceById(db, propertyId) || {},
      grid: propertiesModel.platformPrices(propertyId),
      tariffChangedSinceBooking: getTariffJournal().hasEventAfter(propertyId, bookingDate),
    }),
  });
}
async function calculatePrice(req, res) {
  // specs/tech/reservations-backend-mvc.md rule 20 — the shape of the fields, before anything reads them; what the row
  // being quoted stores is not re-judged.
  const shapeRowId = positiveId(req.body.reservationId) || positiveId(req.body.devisId);
  const shapeRefusal = stayShapeRefusal(req.body, shapeRowId ? model.getRow(shapeRowId) : null);
  if (shapeRefusal) return res.status(400).json(shapeRefusal);

  // specs/tech/reservations-backend-mvc.md rule 11 — sound dates before any pricing or availability check; rule 13 —
  // the fiche of a stay or devis quotes its stored dates even past the horizon.
  const quotedRowId = Number(req.body.reservationId || 0) || Number(req.body.devisId || 0);
  const quotedStored = quotedRowId > 0 ? model.getRow(quotedRowId) : null;
  // A stay a plugin composes (rule 3): its own columns (lead property, party, times) are set before anything below reads them.
  req.body = staySeams.normalized(req.body, quotedStored);
  // specs/sas/offer-whole-complement.md rule 5 — « Tout offrir » / the added people's toggle: the quote is the stay without them; the lines they leave are served offered.
  const removedGuestLines = req.body.removeAddedGuests === true && quotedStored && quotedStored.kind === 'reservation' && Number(quotedStored.complementPaid || 0) !== 1
    ? model.arrivalComplementDetailOf(model.getByIdWithDetails(quotedRowId)).detail.filter((line) => line.addedGuests === true) : [];
  if (req.body.removeAddedGuests === true && quotedStored) req.body = withAddedGuestsRemoved(req.body, withGapBasis(quotedStored, quotedRowId));
  // specs/tech/reservations-backend-mvc.md rule 19 — the money the save would refuse, refused here too.
  const financeError = validateStayFinance(req.body, quotedStored);
  if (financeError) return res.status(400).json(financeErrorBody(financeError));

  // Rule 15 — the numbers of the lines and the party, before anything reads them.
  const inputRefusal = lineInputRefusal(req.body, quotedRowId > 0 ? bookingLinesModel.getStoredTypedCounts(quotedRowId) : {}, quotedStored);
  if (inputRefusal) return res.status(400).json(inputRefusal);
  const quotedRow = quotedRowId > 0 ? reservationsControllerModel.findReservationsStartDateEndDateById(db, quotedRowId) : null;
  const datesRefusal = stayDatesRefusal(req.body.startDate, req.body.endDate, { stored: quotedRow });
  if (datesRefusal) return res.status(400).json(stayDatesRefusalBody(datesRefusal));
  // Rule 13 (second reading) — the occurrences and sessions lie on the stay's days, unless already stored.
  const itemsRefusal = stayItemDatesRefusal({
    options: req.body.selectedOptions, resources: req.body.selectedResources,
    startDate: req.body.startDate, endDate: req.body.endDate,
    stored: quotedRow ? bookingLinesModel.getStoredItemDates(quotedRowId) : null,
  });
  if (itemsRefusal) return res.status(400).json(stayDatesRefusalBody(itemsRefusal));

  const propertyId = Number(req.body.propertyId);
  if (typeof db.ensureDefaultTimedOptionsForProperty === 'function' && Number.isFinite(propertyId) && propertyId > 0) {
    // specs/tech/reservations-backend-mvc.md rule 26 (audit R40-RES-L1) — the default timed options are linked to a real
    // logement only: one that names nothing is refused as on suggest-beds (that INSERT was a foreign-key 500).
    if (!reservationsControllerModel.findPropertiesExistsById(db, propertyId)) return res.status(404).json({ error: 'Logement non trouvé' });
    db.ensureDefaultTimedOptionsForProperty(propertyId);
  }

  const reservationId = Number(req.body.reservationId || 0);
  // Rule 94 reading (loop t14 S14-1) — the fiche of a stay (stored or new) numbers a repeated free label as its save will, so a new
  // « Bois » beside a stored one is priced as « Bois (2) » without the stored line's facts (`withTypedCustomTitles` keeps the typed text).
  // A devis too (loop t15 S15-3): its write numbers them the same way.
  // Rule 13 (arrival-complement-gap-lines) — a stored stay's custom lines keep the contributions their rows hold, so a line paid in the solde is not read as gap.
  const carried = { customOptions: numberedCustomLinesOf(reservationId, req.body.customOptions) };
  if (reservationId > 0) carryStoredCustomContribs(reservationId, carried);
  const previewCustomOptions = carried.customOptions;
  // Rule 94 reading (loop t14 S14-3) — a stored stay is previewed on the save's routing: its stored payment flags and, on a locked fiche, the
  // window's pins (`midStayWindowRouting` + `pinStoredRouting`, the save's own functions).
  const previewLines = previewRoutedLines(req, reservationId, previewCustomOptions);
  const previewPaidFlags = reservationId > 0 && model.getRow(reservationId)
    ? storedPaymentFlagsOf(model.getRow(reservationId), depositDisabledOf(reservationId, req.body.depositDisabled))
    : { depositPaid: req.body.depositPaid, balancePaid: req.body.balancePaid };
  // A devis being edited locks its prices too, for as long as the quote is valid — same snapshot, same
  // engine inputs (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13). The fiche sends `devisId`
  // so this preview shows exactly what the save will store; without it the operator saw today's
  // tariffs on screen and the quoted ones in the PDF.
  const devisId = Number(req.body.devisId || 0);
  const forceCurrentPricing = Boolean(req.body.forceCurrentPricing);
  let lockedPricing = {
    lockedNightlyBreakdown: req.body.lockedNightlyBreakdown,
    lockedOptionLines: req.body.lockedOptionLines,
    lockedResourceLines: req.body.lockedResourceLines,
  };
  const lockedBookingId = reservationId > 0 ? reservationId : (devisId > 0 && !isDevisPricingExpired(devisId) ? devisId : 0);
  if (lockedBookingId > 0 && !forceCurrentPricing) {
    const existingBooking = model.getPropertyIdOf(lockedBookingId);
    if (existingBooking && (Number(existingBooking.propertyId) === Number(req.body.propertyId) || composesStay(db, lockedBookingId))) {
      lockedPricing = model.getPricingSnapshot(lockedBookingId);
    }
  }

  // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-12 — the freeze is the SERVER's
  // call, not the client's: it depends on whether the instalment carrying the tax has been collected,
  // which the fiche cannot know better than the database. The client only ever asks for the opposite,
  // through « Recalculer la taxe de séjour » (`refreshTouristTax`). No reservationId → nothing stored
  // to pin, so a fresh fiche always prices live.
  const engineInput = {
    db,
    propertyId,
    startDate: req.body.startDate,
    endDate: req.body.endDate,
    checkInTime: req.body.checkInTime,
    checkOutTime: req.body.checkOutTime,
    adults: req.body.adults,
    children: req.body.children,
    teens: req.body.teens,
    // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 16 — a baby pays nothing but occupies the
    // lodging, and the tourist tax divides the night by the OCCUPANTS. `create`/`update` have always
    // passed it; this preview did not, so a stay with a cot showed one tax on screen and stored
    // another — and the « Suivi taxe de séjour » declaration sided with the save.
    babies: req.body.babies,
    babyBeds: req.body.babyBeds,
    // specs/options/baby-bed-supplement.md §3.3 rule 14 — the SAVED booking, whatever the state of its price
    // lock (an expired devis still keeps its cots free), so this preview shows what the save stores.
    bookingId: reservationId > 0 ? reservationId : devisId,
    discountPercent: req.body.discountPercent,
    discountTarget: req.body.discountTarget,
    discountFixedAmount: fixedDiscountEuros(req.body.discountAmountCents),
    stayDiscount: stayDiscountOf(req.body),
    lineFacts: reservationId > 0 ? lineFactsForSave(reservationId, previewLines.customOptions) : {},
    customPrice: req.body.customPrice,
    selectedOptions: previewLines.options,
    customOptions: previewLines.customOptions,
    selectedResources: previewLines.resources,
    depositPaid: previewPaidFlags.depositPaid,
    balancePaid: previewPaidFlags.balancePaid,
    extraGuestSurchargeOffered: req.body.extraGuestSurchargeOffered,
    // specs/payments/reservation-payment-ledger.md rule 46, reading of 2026-11-05 — a solde paid before its acompte: the acompte
    // still owed is judged from the stored one, as the save does, never from a figure an earlier preview answered.
    depositAmount: soldePaidBeforeAcompte(reservationId) ? model.getRow(reservationId).depositAmount : req.body.depositAmount,
    depositAmountOverride: req.body.depositAmountOverride,
    // specs/payments/reservation-payment-ledger.md rule 7 — the live quote prices the per-reservation opt-out
    // like the save does, so the ledger's solde is the one « Enregistrer » will store.
    depositDisabled: depositDisabledOf(reservationId, req.body.depositDisabled),
    // specs/sas/adjustable-complement-amounts.md §3.2 rule 13 — applied last by the engine, over every
    // other branch, so it corrects even a frozen complement.
    complementAmountOverride: req.body.complementAmountOverride,
    balanceAmount: req.body.balanceAmount,
    offeredOptionIds: req.body.offeredOptionIds,
    lockedOptionUnits: req.body.lockedOptionUnits,
    lockedResourceUnits: req.body.lockedResourceUnits,
    stayComposition: req.body.stayComposition,
    lockedNightlyBreakdown: lockedPricing.lockedNightlyBreakdown,
    // specs/pricing/tariff-recipes.md §3.2 rule 12bis — replay the tariff the reservation was sold
    // under. « Utiliser les tarifs actuels » (refreshPricingToCurrent) drops it with the rest of the
    // snapshot: re-pricing stays possible, but only as a deliberate act.
    lockedTariff: lockedPricing.lockedTariff,
    lockedOptionLines: lockedPricing.lockedOptionLines,
    lockedResourceLines: lockedPricing.lockedResourceLines,
    platform: req.body.platform,
    touristTaxInComplement: req.body.touristTaxInComplement,
    autoOptionsInComplement: previewLines.autoOptionsInComplement,
    // Same lift as the save below: a changed party or date re-prices, so the preview shows what the save stores.
    ...frozenTouristTaxInputs(db, reservationId, req.body.refreshTouristTax || (reservationId > 0 && !sameStayAsSold(model.getRow(reservationId), req.body))),
    // Read-only preview: the baseline is only CAPTURED on save, never here.
    ...midStayQuoteInputs(db, reservationId),
    // The window's engine baseline, as the save prices on it (loop t15 S15-2).
    ...(previewLines.windowEngineInputs || {}),
    // specs/payments/payment-schedule-and-cancellation.md §3.1 — same booking context as the save, so the
    // échéances shown on the fiche are the ones that will be stored.
    // A new devis (`kind: 'devis'`, no id) is priced as the devis its create stores (rule 19, audit R33-M-L1).
    ...scheduleQuoteInputs(db, reservationId > 0 ? reservationId : devisId, {
      editedStartDate: req.body.startDate,
      newDevis: !(reservationId > 0) && !(devisId > 0) && req.body.kind === 'devis',
    }),
    // specs/platforms/platform-commission-line.md — feed the operator-entered platform commission so the quote
    // returns the « total séjour − commission = net perçu » figures for the summary block.
    platformCommissionAmount: req.body.platformCommissionAmount,
    // specs/platforms/platform-per-echeance-commission.md — the acompte commission (solde = platformCommissionAmount).
    acompteCommissionAmount: req.body.acompteCommissionAmount,
    // specs/platforms/platform-payment-entry.md — the brut pins the total séjour (finalPrice = brut, accommodation
    // back-solved). Forwarded so the live preview reflects it.
    platformGrossAmount: req.body.platformGrossAmount,
    // specs/platforms/platform-extra-guest-complement.md §3.2 — previewed exactly as the save will capture it.
    platformPaidGuests: resolvePlatformPaidGuests(reservationId > 0 ? model.getRow(reservationId) : null, req.body),
    // specs/tourist-tax/platform-added-guests-tourist-tax.md rules 1, 7.
    platformPaidAdults: resolvePlatformPaidAdults(reservationId > 0 ? model.getRow(reservationId) : null, req.body),
    platformPaidOccupants: resolvePlatformPaidOccupants(reservationId > 0 ? model.getRow(reservationId) : null, req.body),
    storedTouristTaxAddedGuests: reservationId > 0 ? (model.getRow(reservationId) || {}).touristTaxAddedGuestsAmount : 0,
    storedTouristTaxSoldParty: reservationId > 0 ? (model.getRow(reservationId) || {}).touristTaxSoldParty : null,
    // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 6 — the tourist tax the platform kept,
    // which comes back out of the brut. Forwarded on the SAVE paths too, not just the preview: the
    // fiche and the books have to price identically (the divergence platform-payment-entry had to fix).
    platformTouristTaxAmount: req.body.platformTouristTaxAmount,
    // specs/platforms/platform-deposit-toggle.md — whether this platform takes an acompte (global per platform).
    platformTakesDeposit: resolvePlatformTakesDeposit(req.body.platform),
    // specs/platforms/platform-payout-due-date.md — the platform's payout delay, which sets the solde deadline
    // at `endDate + N` instead of the guest-facing J-30.
    platformPayoutDueDays: resolvePlatformPayoutDueDays(req.body.platform),
  };
  // specs/payments/reservation-refunds.md rule 36 — a stored paid acompte or solde is priced on what it
  // collected, as the save does, whatever amount the fiche still carries from an earlier preview.
  if (reservationId > 0) {
    const stored = model.getRow(reservationId);
    if (stored && Number(stored.depositPaid || 0) === 1 && engineInput.depositPaid) engineInput.depositAmount = stored.depositAmount;
    if (stored && Number(stored.balancePaid || 0) === 1 && engineInput.balancePaid) engineInput.balanceAmount = stored.balanceAmount;
    if (stored && Number(stored.complementPaid || 0) === 1) Object.assign(engineInput, { complementPaid: true, complementAmount: stored.complementAmount });
  }
  // specs/sas/offer-whole-complement.md rule 13 — the stored end-of-stay lines the form offers: the engine prices the end of stay the save will store.
  const offeredEndOfStayKeys = sanitiseEndOfStayKeys(req.body.endOfStayOfferedLines);
  let offeredEndOfStayRow = null;
  const storedForEndOfStay = reservationId > 0 && offeredEndOfStayKeys !== undefined ? model.getRow(reservationId) : null;
  if (storedForEndOfStay && !endOfStayCollected(storedForEndOfStay)) {
    const offered = withEndOfStayOffers(parseDetailLines(storedForEndOfStay.endOfStayComplementDetail), offeredEndOfStayKeys);
    const { lines } = reconcileEndOfStayLines({ lines: keepRealLines(offered), override: storedForEndOfStay.endOfStayComplementAmountOverride });
    const detail = JSON.stringify(lines);
    Object.assign(engineInput, { endOfStaySasAmount: sasDetailAmount(detail), endOfStaySasAmountAuto: sasDetailAmountAuto(detail) });
    offeredEndOfStayRow = { ...storedForEndOfStay, endOfStayComplementDetail: detail };
  }
  // specs/platforms/platform-host-statement-and-commission-vat.md rule 2 — the lines the statement's options imply, shown before they are saved.
  const statementOptions = settleStatementOptions(engineInput, req.body.platformOptionsAmount);
  if (!gateInsurance(res, engineInput, reservationId > 0 ? reservationId : devisId)) return;
  let quote = calculateReservationQuote(engineInput);
  // The insurance price a plugin sets (specs/plugins/plugins-phase-3b-neat.md rule 2): the live preview may
  // call out and warms the cache the save then reads, so the fiche announces what the save will bill.
  quote = await quotePostProcessors.applyLive({ engineInput, quote, calculate: calculateReservationQuote });
  if (quote.error) return res.status(quote.status || 400).json({ error: quote.error });
  // Rules 10-12 — the gap lines the form offers lower the complement by their amount (the adjustment the save will store): the quote is priced under it.
  const offeredGapKeys = reservationId > 0 && Number(engineInput.complementPaid ? 1 : 0) !== 1 ? sanitiseGapKeys(req.body.complementOfferedGaps) || [] : [];
  quote.complementDetailLines = flagAddedGuestLines(quote.complementDetailLines, reservationId > 0 ? withGapBasis(model.getRow(reservationId), reservationId) : null, req.body);
  if (offeredGapKeys.length) {
    const derived = overrideAfterOfferedGaps({ auto: quote.complementAmountAuto, detail: quote.complementDetailLines || [], keys: offeredGapKeys });
    if (derived != null) {
      // The lines stay laid out against the engine's own amount: under the adjustment they would fold into one « Complément d'arrivée ».
      const autoLines = quote.complementDetailLines;
      engineInput.complementAmountOverride = derived;
      // The post-processors price it again: the insurance a plugin set on the first run must survive the re-run.
      quote = await quotePostProcessors.applyLive({ engineInput, quote: calculateReservationQuote(engineInput), calculate: calculateReservationQuote });
      quote.complementDetailLines = autoLines;
    }
  }
  // specs/pricing/pricing-components.md §3 rule 15 — the fiche prints one VAT line per rate, ready to render.
  quote.vatByRate = vatByRateOf(quote);
  // Rule 78 of the payment ledger spec — the « Prix hébergement » fold, served with the preview (not by the engine, whose quote stays key for key).
  quote.accommodationDetail = accommodationDetailOf({ nights: quote.nightlyBreakdown, shown: quote.accommodationAdjustedPrice });
  // specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.2 rule 7 reading R32-RES-M1 — the validity date the save will write,
  // for the fiche's « Valide jusqu'au » chip while the edit is unsaved.
  if (!(reservationId > 0) && engineInput.kind === 'devis') quote.validUntil = engineInput.validUntil || null;
  quote.typedCountAlerts = alertsForQuote(
    quote, req.body, req.body.selectedOptions,
    reservationId > 0 || devisId > 0 ? model.getRow(reservationId > 0 ? reservationId : devisId) : null,
  );
  // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 7bis — the merged « complément de fin de
  // séjour » block, rebuilt from THIS quote so the card follows every edit live instead of showing
  // the last save. Payment flags and the deferral marker come from the stored row: the fiche's
  // buttons persist them immediately, so the row is always current.
  let arrivalAdjustment = null;
  if (reservationId > 0) {
    const row = offeredEndOfStayRow || model.getRow(reservationId);
    if (row) {
      // specs/payments/refund-and-complement-math-on-the-server.md rule 9 — the card's figures are the server's.
      const adjustment = model.getByIdWithDetails(reservationId).complementAdjustment;
      quote.checkoutComplement = buildLiveCheckoutComplement({
        row, quote, adjustment, override: engineInput.complementAmountOverride, offeredGapKeys, removedGuestLines,
      });
      if (removedGuestLines.length || quote.complementDetailLines.some((line) => line.addedGuests === true)) quote.addedGuestsRemoval = addedGuestsRemovalOf(withGapBasis(row, reservationId));
      quote.complementAdjustDisabledReason = quote.checkoutComplement.adjustDisabledReason;
      quote.endOfStayComplementLines = liveEndOfStayLines(row, quote);
      arrivalAdjustment = adjustment;
    }
    // specs/sas/complement-buckets-by-moment.md rule 4 (reading R30-C-L1) — the live panel files the complement where the
    // merged card does: the block's row-aware `deferred`, never the raw marker.
    if (row && quote.complementSplit) {
      quote.complementSplit = splitComplementBuckets({
        complementAmount: quote.complementAmount,
        midStaySettledTotal: quote.complementSplit.duringStay,
        endOfStayComplementTotal: quote.endOfStayComplementTotal,
        filedAtEndOfStay: quote.checkoutComplement.deferred,
      });
    }
    // specs/payments/reservation-refunds.md rule 34 — the trop-perçu the fiche shows, live.
    if (row) Object.assign(quote, liveOverpayment(reservationId, engineInput));
    // specs/payments/fiche-payment-coverage.md rule 13 — what paid each line the fiche draws, for the screen to show while nothing is edited.
    if (row && !isReceptionOnly(req.user)) attachLiveCoverage({ db, row, quote });
  }

  // Rules 11-12 — the total the operator typed on the complement card, converted into the arrival adjustment the save stores.
  if (req.body.complementTypedAmount != null) {
    const block = quote.checkoutComplement || {};
    quote.complementAmountOverrideDerived = arrivalOverrideFromTyped({
      typed: req.body.complementTypedAmount, floor: arrivalAdjustment ? arrivalAdjustment.floor : 0, endOfStayAmount: block.endOfStayAmount, deferred: Boolean(block.deferred) && block.amount > 0,
    });
  }

  // specs/payments/reservation-payment-ledger.md rules 1, 7 — the ledger follows the live quote; the paid
  // states come from the stored row. A reception-only user never sees the amounts.
  if (!isReceptionOnly(req.user)) {
    const storedId = reservationId > 0 ? reservationId : devisId;
    const storedRow = storedId > 0 ? model.getRow(storedId) : null;
    const live = {
      platform: req.body.platform,
      depositDisabled: engineInput.depositDisabled,
      depositAmountOverride: req.body.depositAmountOverride,
      platformPayoutAmount: req.body.platformPayoutAmount,
      startDate: req.body.startDate,
      ...(storedRow ? {} : { kind: devisId > 0 ? 'devis' : 'reservation' }),
    };
    // Rule 45 — whether today's quote differs from the stored money (amounts or due dates): the fiche
    // then shows the stored summary, never live lines next to stored totals.
    if (storedRow && storedRow.kind !== 'devis') {
      const c = (v) => toCentsStrict(round2(v));
      quote.storedDrift = ['finalPrice', 'touristTaxTotal', 'depositAmount', 'balanceAmount', 'complementAmount']
        .some((f) => c(quote[f]) !== c(storedRow[f]))
        || String(quote.depositDueDate || '') !== String(storedRow.depositDueDate || '')
        || String(quote.balanceDueDate || '') !== String(storedRow.balanceDueDate || '');
    }
    quote.notices = pricingNoticesOf({ quote, body: req.body, storedRow });
    quote.depositDisabledLockedReason = depositDisabledLockedReasonOf(reservationId);
    quote.generalDepositOff = isGeneralDepositOff(db);
    // specs/payments/quote-installments-switch.md rule 2 — a devis not saved yet follows this setting until the operator chooses.
    if (req.body.kind === 'devis' || devisId > 0) {
      quote.quoteInstallmentsGeneral = areQuoteInstallmentsEnabled(db);
      // Rules 5-6 — the schedule follows the draft (switch, count, dates, total) before the save; a devis is always on a direct channel.
      const draft = (field) => (req.body[field] !== undefined ? req.body[field] : storedRow ? storedRow[field] : null);
      quote.paymentOffer = devisPaymentOffer({
        general: quote.quoteInstallmentsGeneral,
        stored: draft('quoteInstallmentsOffered'),
        storedCount: draft('quoteInstallmentsCount'),
        direct: true,
        open: !storedRow || (!storedRow.convertedReservationId && (storedRow.devisStatus || 'draft') !== 'converted'),
        startDate: req.body.startDate,
        validUntil: quote.validUntil || (storedRow && storedRow.validUntil) || null,
        today: getTodayIsoDate(),
        totalAmount: Number(quote.depositAmount || 0) + Number(quote.balanceAmount || 0),
        devisNumber: storedRow ? storedRow.devisNumber : null,
        snapshotJson: storedRow ? storedRow.quoteOfferSnapshot : null,
      });
    }
    quote.touristTaxInComplementLockedReason = taxInComplementLockedReason(db, storedRow);
    quote.platformStatement = platformStatementOf({ body: req.body, quote, statementOptions, storedRow });
    quote.platformPriceCheck = platformPriceCheckOf({
      quote,
      body: req.body,
      propertyId,
      storedRow,
      devisId,
      nightsReplayed: Array.isArray(lockedPricing.lockedNightlyBreakdown) && lockedPricing.lockedNightlyBreakdown.length > 0,
      bookingDate: bookingDayOf(scheduleQuoteInputs(db, storedId).bookingDate),
    });
    quote.ledger = ledgerFor({
      row: storedRow,
      quote,
      live,
      propertyId,
      overpayment: { ttc: quote.overpaymentTtc, lines: quote.overpaymentLines, method: quote.overpaymentMethod, cash: quote.overpaymentCash || null },
    });
    // Rule 21 — the amount editor asks; the server answers the refusal or the consequence.
    const edit = req.body.ledgerEdit;
    if (edit && (edit.row === 'deposit' || edit.row === 'balance')) {
      const startedStay = Boolean(storedRow && storedRow.kind === 'reservation'
        && stayStartedNow(storedRow.id));
      const unlocked = Boolean(req.body.unlockPast && userHasRole(req.user, ADMIN));
      const pastLocked = startedStay && !unlocked;
      quote.ledgerEdit = evaluateLedgerEdit({
        row: edit.row,
        amount: edit.amount,
        quote,
        ledger: quote.ledger,
        stored: storedRow || {},
        pastLocked,
        priceFrozen: startedStay && unlocked,
        evaluate: (customPrice) => quotePostProcessors.applySync({
          engineInput: { ...engineInput, customPrice },
          quote: calculateReservationQuote({ ...engineInput, customPrice }),
          calculate: calculateReservationQuote,
        }),
      });
    }
    // specs/reservations/manual-price-on-placement-change.md — a manual price decided for another placement is put back to the operator.
    quote.manualPriceReview = manualPriceReviewOf({ body: req.body, quote, engineInput, storedRow });
  }

  quote = quoteWithJudgement(quote, judgeStayRules({
    quote,
    platform: req.body.platform,
    // specs/reservations/platform-stays-always-saveable.md rule 8 — judged against the STORED stay, never a client claim.
    movement: stayMovement(quotedStored && quotedStored.kind === 'reservation' ? quotedStored : null, req.body),
    capacityBreach: guestCapacityBreachOf(propertyId, req.body),
  }));
  res.json(withTypedCustomTitles(withCustomLineKeys(quote), req.body.customOptions, previewLines.customOptions));
}
// specs/reservations/manual-price-on-placement-change.md rules 1-11 — the reference placement is priced here, never sent as an amount: its
// stored placement replays the stored tariff snapshot, so its tariff is the stored `totalPrice`; any other is priced like the
// fiche. Each choice is the fiche's own quote at that manual price.
function manualPriceReviewOf({ body, quote, engineInput, storedRow }) {
  const ref = body.customPriceReference;
  if (!ref || typeof ref !== 'object') return null;
  const reference = {
    propertyId: Number(ref.propertyId),
    startDate: String(ref.startDate || ''),
    endDate: String(ref.endDate || ''),
  };
  if (!(reference.propertyId > 0) || !reference.startDate || !reference.endDate) return null;
  const placement = { propertyId: Number(engineInput.propertyId), startDate: body.startDate, endDate: body.endDate };
  const excluded = Boolean(quote.platformSale)
    || Boolean(storedRow && storedRow.kind === 'reservation' && stayStartedNow(storedRow.id));
  if (excluded || reference.propertyId === placement.propertyId && reference.startDate === placement.startDate
    && reference.endDate === placement.endDate) return null;
  const isStored = Boolean(storedRow) && Number(storedRow.propertyId) === reference.propertyId
    && storedRow.startDate === reference.startDate && storedRow.endDate === reference.endDate;
  // Rule 17 — the reference comes from the client: dates the stay rules refuse (reversed, impossible, outside the D6 window, over D7's cap)
  // price nothing sound. The stored placement is exempt, as on any save.
  if (stayDatesRefusal(reference.startDate, reference.endDate, isStored ? { stored: storedRow } : undefined)) return null;
  const snapshot = isStored ? model.getPricingSnapshot(storedRow.id) || {} : null;
  const referenceQuote = calculateReservationQuote({
    ...engineInput,
    ...reference,
    ...(snapshot ? { lockedNightlyBreakdown: snapshot.lockedNightlyBreakdown, lockedTariff: snapshot.lockedTariff } : {}),
  });
  if (!referenceQuote || referenceQuote.error) return null;
  const nameOf = (id) => (reservationsControllerModel.findPropertiesNameById(db, id) || {}).name || '';
  return buildManualPriceReview({
    customPrice: body.customPrice,
    reference: {
      ...reference, propertyName: nameOf(reference.propertyId), quote: referenceQuote,
      useBreakdown: !isStored || (Array.isArray(snapshot.lockedNightlyBreakdown) && snapshot.lockedNightlyBreakdown.length > 0),
    },
    placement: { ...placement, propertyName: nameOf(placement.propertyId), quote },
    excluded,
    evaluate: (customPrice) => quotePostProcessors.applySync({
      engineInput: { ...engineInput, customPrice },
      quote: calculateReservationQuote({ ...engineInput, customPrice }),
      calculate: calculateReservationQuote,
    }),
  });
}
// Rule 94 reading (loop t14 S14-1) — the preview prices a repeated label under its number (`key`), but echoes the text the operator typed: the
// fiche writes each quote line's title back into its field on every keystroke, and a « (2) » appearing under the cursor would be typed over.
// The save stores the numbered label, and the fiche shows it once it re-reads.
function withTypedCustomTitles(quote, postedLines, pricedLines) {
  if (!quote || !Array.isArray(quote.optionLines) || !Array.isArray(postedLines) || !Array.isArray(pricedLines)) return quote;
  const typed = new Map();
  postedLines.forEach((line, index) => {
    const priced = pricedLines[index];
    if (line && priced && priced.description !== line.description) typed.set(String(line.customKey || `custom_${index + 1}`), String(line.description || '').trim());
  });
  if (typed.size === 0) return quote;
  return {
    ...quote,
    optionLines: quote.optionLines.map((line) => (line && line.isCustom && typed.has(String(line.customKey)) ? { ...line, title: typed.get(String(line.customKey)) } : line)),
  };
}
// Pricing-components rule 114 (loop t8 UI8-5, reading of 2026-11-16) — the fiche's live quote names each custom line by the server's own key
// (`extraLineKey`), the key `refundedLoweredLines` uses. Served here, not by the engine: its quote stays key for key what it was (rule 4).
function withCustomLineKeys(quote) {
  if (!quote || !Array.isArray(quote.optionLines)) return quote;
  return {
    ...quote,
    optionLines: quote.optionLines.map((line) => (line && line.isCustom && !line.key ? { ...line, key: extraLineKey({ isCustom: true, title: line.title }) } : line)),
  };
}

module.exports = { calculatePrice };
