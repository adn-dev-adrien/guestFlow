/**
 * Reservations controller — orchestrates each endpoint: parse input → finance validation → pricing
 * engine → occupancy/capacity checks → model writes → response shaping. Holds the flow that used to
 * live inline in routes/reservations.js; all SQL is in reservationsModel, all rules in utils.
 */
const { platformDisplay } = require('../../calendar/utils/platformDisplay');

const { todayIso: localTodayIso, localNow } = require('../../../shared/localDate');
const { settleTaxFall } = require('../../pricing/utils/touristTaxFallBooking');
const db = require('../../../database');
const sessionEquipment = require('../utils/sessionEquipment');
const { withComposedPropertyLabel, cautionDefaultOf } = require('../utils/stayComposers');
const stayRepository = require('../ports/stayRepository').create(db);
const { nextLineId } = require('../utils/lineRowTarget');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { splitPaidLineSessions } = require('../../payments/utils/paidLineSessions');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const { storedSaleFiguresOfRow } = require('../../pricing/utils/pricing/storedSaleFigures');
const { lineInputRefusal } = require('../../pricing/utils/lineInputBounds');
const { stayShapeRefusal } = require('../utils/stayInputShape');
const { positiveId, scalarQuery } = require('../../emails/utils/bodyText');
const { isWrongFieldType, WRONG_FIELD_TYPE } = require('../../settings/utils/bodyParserRefusal');
const {
  quoteStoredReservation, pricingUnchangedFromStored, pinStoredPricing, pinSaleDelta,
} = require('../utils/storedReservationQuote');
const {
  midStayQuoteInputs, scheduleQuoteInputs, resolvePlatformTakesDeposit, resolvePlatformPayoutDueDays, frozenTouristTaxInputs,
} = require('../utils/reservationQuoteContext');
const { resolvePlatformPaidGuests, resolvePlatformPaidAdults, resolvePlatformPaidOccupants } = require('../../calendar/utils/platformPaidGuests');
const { validateFinanceInputs, validateStayFinance, financeErrorBody } = require('../../finance/utils/financeValidation');
const { stayDiscountOf, hasStayDiscountFields, stayDiscountRefusal, stayDiscountHistoryText } = require('../../pricing/utils/stayDiscountInput');
const { cotsRefusal, resourceRefusal } = require('../../catalogue/utils/stockPeak');
const { stayDatesRefusal, stayDatesRefusalBody, stayItemDatesRefusal } = require('../utils/stayDates');
const { checkPlanningRange } = require('../../calendar/utils/planningDateRange');
const { parseGroup, collectibleArrivalBuckets } = require('../utils/arrivalPaymentGroup');
const { endOfStaySettled, endOfStayCollectRefusal, isCheckoutDone } = require('../utils/endOfStayCheckout');
const { validateArrivalPaymentDate } = require('../utils/arrivalPaymentDate');
const { buildArrivalPaymentDetail } = require('../utils/arrivalPaymentDetail');
const { resolveArrivalPaymentAdjustment } = require('../utils/arrivalPaymentAdjustment');
const { withdrawForStay, datesTakenMarker } = require('../utils/datesTaken');
const { getNightBlocksFromTimes, buildOccupiedDatesFromReservations } = require('../utils/occupancy');
const { computeNextIcalSyncLocked, getTodayIsoDate } = require('../utils/reservationHelpers');
const { buildAuditSnapshotFromPayload, computeAuditChanges } = require('../utils/reservationAudit');
const { arrivalPaymentText, coveredText, historyMoney } = require('../utils/arrivalPaymentHistoryText');
const { suggestBedDistribution } = require('../utils/bedDistribution');
const { statementCommission, taxPaidOf } = require('../../finance/utils/platformCommission');
const { isNamedChannel, saleChannel } = require('../../catalogue/utils/saleChannel');
const { platformDisplayName } = require('../utils/attributionChannel');
const platformsModel = require('../../calendar/models/platformsModel');
const { settleStatementOptions, hasStatementOptions } = require('../../finance/utils/platformStatementOptions');
const { statementReadout } = require('../../finance/utils/platformStatementReadout');
const { touristTaxGapOf } = require('../../pricing/utils/pricing/storedSaleFigures');
const { commissionBookingSentence } = require('../../finance/utils/commissionBooking');
const { paymentMarkEntries } = require('../../payments/utils/paymentMarkHistory');
const { setAsideOne, soleOverlapIs, flagConflictPair, OPERATOR_REASON } = require('../utils/supersededDuplicates');
const { carriesMoney } = require('../utils/stayMoney');
const { unclaimedRise, unlockedPriceRefusal, platformSwitchRefusal } = require('../utils/savePriceGuards');
const paidLineJudgment = require('../../payments/utils/paidLineJudgment');
const { readsSaleLines } = require('../../catalogue/utils/saleLinesReaders');
const { cashNoteExcessCents } = require('../../finance/utils/cashNoteExcess');
const { checkGuestCapacity } = require('../utils/capacity');
const { judgeStayRules, quoteWithJudgement, stayMovement } = require('../utils/stayRuleJudgement');
const { partyOf, nightsOf, typedCountAlerts, typedCountsErrorPayload } = require('../utils/typedCounts');
const { clearContribsOnUnflip } = require('../../payments/utils/forceItemContribsCapture');
const { recordStayPayment, defaultDeps: stayPaymentDeps } = require('../utils/stayPaymentRecorder');
const paymentProviders = require('../../payments/utils/paymentProviders');
const { resolveComplementPayment } = require('../utils/complementPayment');
const {
  storedMidStayLines, extraLineKey, parseBaseline, settledByKey,
} = require('../utils/midStayExtras');
const { isArrivalValidated } = require('../../pricing/utils/pricing/stayClock');
const { numberRepeatedCustomLines } = require('../../pricing/utils/pricing/storedLines');
const { planMidStayNote } = require('../utils/midStayNotePlan');
const establishmentClosuresModel = require('../../calendar/models/establishmentClosuresModel');
const { emit: emitPluginEvent } = require('../../../plugins/sdk/eventBus');
const reservationsModel = require('../models/reservationsModel');
const bookingLinesModel = require('../models/bookingLinesModel');
const vatRegimeModel = require('../../finance/models/vatRegimeModel');
const termsController = require('../../settings/controllers/termsController');
const quotePostProcessors = require('../../pricing/utils/quotePostProcessors');
const insuranceOffer = require('../utils/insuranceOffer');
const { bookingDayOf } = require('../../finance/utils/vatRegime');
const resourceOffer = require('../../catalogue/utils/resourceOffer');
const { reservationBlocks } = require('../../../plugins/hostSupport/pluginReservationBlocks');
const staySeams = require('../utils/staySeams');
const { composes: composesStay } = require('../utils/stayComposers');
const { roundMoneyStrict, toCentsStrict, toCents } = require('../../../shared/money');

// specs/plugins/plugins-phase-3b-neat.md rule 5 — while no plugin offers the cancellation insurance, a booking
// keeps the line it carries exactly as stored and cannot gain one. Applies the gate to the engine
// input; answers 422 and returns false when the payload adds the insurance.
function gateInsurance(res, engineInput, bookingId) {
  const gate = insuranceOffer.gateSelection({
    db, bookingId, selectedOptions: engineInput.selectedOptions, lockedOptionLines: engineInput.lockedOptionLines,
  });
  if (gate.error) {
    res.status(gate.error.status).json({ error: gate.error.error, code: gate.error.code });
    return false;
  }
  engineInput.selectedOptions = gate.selectedOptions;
  engineInput.lockedOptionLines = gate.lockedOptionLines;
  // « Offert » is frozen too: a payload cannot turn the stored line into a free one, or back.
  engineInput.offeredOptionIds = insuranceOffer.freezeOffered(engineInput.offeredOptionIds, gate);
  // specs/plugins/plugins-phase-3c-hourly-resources.md rule 18 — the same for a resource sold by the hour
  // while no plugin offers it: kept as stored, never added.
  const resources = resourceOffer.gateResources({
    db, bookingId, selectedResources: engineInput.selectedResources, lockedResourceLines: engineInput.lockedResourceLines,
  });
  if (resources.error) {
    res.status(resources.error.status).json({ error: resources.error.error, code: resources.error.code });
    return false;
  }
  engineInput.selectedResources = resources.selectedResources;
  engineInput.lockedResourceLines = resources.lockedResourceLines;
  return true;
}
const refundsModel = require('../../finance/models/refundsModel');
const { overpayment, overpaymentLinesOf, cashPartOf } = require('../../finance/utils/overpayment');
const { owedOnLineLowered } = require('../../pricing/utils/pricing/refunds/owed');
const { grossOf } = require('../../pricing/utils/pricing/platformPayment');
const refundObligations = require('../../finance/models/refundObligationsModel');
const { overpaymentContext, postesLeft } = require('../../finance/models/refundInputModel');
const { readSplitReceived } = require('../../finance/utils/splitReceived');
const { readComplementPaidSplit } = require('../utils/complementPaidSplit');
const { firstSessionConflict, conflictError: sessionConflictError, sessionKey } = require('../../catalogue/utils/resourceSessionConflicts');
const sessionPlacement = require('../utils/sessionPlacement');
const sessionMoveLock = require('../utils/sessionMoveLock');
const resourceOtherUsesModel = require('../../catalogue/models/resourceOtherUsesModel');
const { formatCurrency } = require('../../devis/utils/devisHelpers');
const refundsController = require('../../finance/controllers/refundsController');
const propertyOptionDefaultsModel = require('../../catalogue/models/propertyOptionDefaultsModel');
const { carriedOfferedDefaultsToRestore } = require('../../catalogue/utils/propertyDefaultOptions');
const { carriedIncludedServicesToRestore } = require('../utils/composedIncludedServices');
const { isReceptionOnly, userHasRole, ADMIN } = require('../../settings/constants/roles');
const { readOnlyRefusal, cautionReturnOnCancelled } = require('../utils/reservationReadOnly');
const { isWithinSasWindow, sasLockReason } = require('../utils/sasEditWindow');
const stayClockModel = require('../models/stayClockModel');
const { fixedDiscountEuros } = require('../../pricing/utils/pricing/discounts');
const { isDevisExpired } = require('../../devis/utils/devisValidity');
const { toOccupancyRow } = require('../utils/upcomingArrivals');
const { heldOccupancyRows } = require('../utils/heldOccupancyRows');
const { toReceptionReservationView, toReceptionReservationList, toReceptionPaymentPatch } = require('../utils/receptionView');
const {
  midStayExtrasWindow, arrivalLineFloors, arrivalExtrasViolations, extrasContentChanged,
} = require('../utils/midStayExtrasWindow');
const { matchStoredCustomLines, renamedCustomLineFacts, withoutRemovedLineFacts, pricedCustomLinesNamingRows } = require('../utils/storedCustomLines');
const { withStoredLineContribs } = require('../utils/storedLineContribs');
const {
  buildLiveCheckoutComplement, isComplementDeferred, mergedEndOfStayAmount, markCarriesEndOfStay, deferralRefusal, endOfStayAloneRefusal,
} = require('../utils/checkoutComplement');
const { splitComplementBuckets } = require('../utils/complementBuckets');
const { createResultRecorder } = require('../../payments/utils/resultRecorder');
const { saveWithDraftClient } = require('../../clients/utils/draftClient');
const { buildLedger } = require('../utils/reservationLedger');
const { decorateLedger } = require('../../payments/utils/pluginLedgerTranches');
const { platformPriceCheck } = require('../../pricing/utils/platformPriceCheck');
const { touristTaxStale, platformCommissionOdd } = require('../../pricing/utils/fichePricingNotices');
const { isDirectChannel } = require('../../calendar/utils/platformNameFormat');
const { buildStoredSummary, attachLiveCoverage } = require('../utils/storedSummary');
const { vatByRateOf } = require('../../finance/utils/vatRecap');
const propertiesModel = require('../../catalogue/models/propertiesModel');
const { getDefaultModel: getTariffJournal } = require('../../pricing/models/tariffChangeJournalModel');
const { evaluateLedgerEdit } = require('../../finance/utils/ledgerAmountEdit');
const { stampComplementPaidSplit } = require('../utils/complementPaidSplit');
const { untickRefusal } = require('../../finance/utils/refundUntickGuard');
const { contribLinesOf, recordRemovedLineContribs } = require('../utils/removedLineContribs');
const { validateCollectionDate } = require('../utils/arrivalPaymentDate');
const { parseNotes: parseMidStayNotes, midStayNoteLocks } = require('../utils/midStayExtras');
const paymentSettlementsModel = require('../../payments/models/paymentSettlementsModel');
const paymentSettlementService = require('../../payments/utils/paymentSettlementService');
const ledgerLinks = require('../../finance/utils/ledgerLinks');
const { taxInComplementLockedReason, platformTakesTaxOnArrival } = require('../../pricing/utils/touristTaxFreeze');

const TAX_IN_COMPLEMENT_LOCKED_MESSAGE = 'Taxe déjà encaissée : décocher le paiement d’abord.';
const installments = require('../../payments/controllers/installmentsController');
const { deactivateOpenLinksBeforeDelete } = require('../../payments/utils/paymentLinkDeactivation');
const paymentLinksStore = require('../../payments/models/paymentLinksModel');
const { buildManualPriceReview } = require('../utils/manualPriceReview');

// specs/payments/reservation-payment-ledger.md §3.1 — the payments ledger of a fiche, built by the server from
// the stored row (paid states, dates, caution, single payment) and, while the fiche is edited, the live
// quote (the unpaid amounts, rule 7). `live` carries the form values the quote does not echo.
function ledgerFor({ row, quote = null, live = {}, propertyId = null, overpayment = null }) {
  const id = row && row.id ? Number(row.id) : null;
  let links = [];
  let refunds = [];
  let penalties = [];
  if (id) {
    try { links = require('../../payments/models/paymentLinksModel').listForStay(id); } catch { links = []; }
    try { refunds = refundsModel.listByReservation(id); } catch { refunds = []; }
    try { penalties = require('../../finance/models/platformPenaltiesModel').listFor(id); } catch { penalties = []; }
  }
  // specs/payments/caution-live-from-property.md §3 — live from the property until received, then frozen.
  let cautionAmount = Number(row && row.cautionAmount) || 0;
  if (!(row && Number(row.cautionReceived || 0) === 1)) {
    const pid = Number(propertyId || (row && row.propertyId) || 0);
    const prop = pid ? db.prepare('SELECT defaultCautionAmount FROM properties WHERE id = ?').get(pid) : null;
    const composedCaution = id ? cautionDefaultOf(db, id) : null;
    cautionAmount = Number(row && row.cautionWaived) === 1 ? 0 : (composedCaution != null ? composedCaution : (Number(prop && prop.defaultCautionAmount) || 0));
  }
  const ledger = buildLedger({
    row,
    quote,
    live,
    links,
    refunds,
    penalties,
    overpayment,
    obligations: id && refundObligations.ready() ? refundObligations.listFor(id, { status: 'open' }) : null,
    midStayNotes: parseMidStayNotes(row && row.midStaySettledNotes),
    cautionAmount,
    installmentPlan: id ? installments.planFor(id) : null,
    storedAccommodationPreArrival: quote ? null : storedAccommodationPreArrivalOf(row),
    canRequest: Boolean(paymentProviders.summary()),
    nightsUnavailable: id ? settleNightsUnavailable(id, links) : false,
    stayReadOnly: id ? require('../../payments/utils/withdrawnPayments').stayIsReadOnly(db, id) : false,
    nettedRefundIds: id && String(row.kind) === 'cancelled' ? refundsModel.nettedRefundIds(id) : null,
    providerLabel: (paymentProviders.declared() || {}).label || null,
    endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }),
    // specs/payments/mixed-method-payments.md rules 30-33 — the stay's split payments, shown on the rows they paid.
    settlements: id ? paymentSettlementsModel.listFor(id) : [],
    today: getTodayIsoDate(),
  });
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 18-19 — the dated bank tranches of a paid row, on the
  // stored fiche only: a quote preview (fired on every edit) is the form's live figures, never the bank's.
  return id && !quote ? decorateLedger(ledger, id) : ledger;
}

// specs/payments/payment-link-lifecycle.md rule 56 (review of #902, O3) — whether booking a payment to settle would land on
// closed or taken nights (the late booking then confirms nobody); asked only when such a payment exists.
function settleNightsUnavailable(id, links) {
  const { isUnsettled } = require('../../payments/utils/withdrawnPayments');
  if (!links.some(isUnsettled)) return false;
  const { unavailableNights } = require('../utils/closedStayDates');
  return Boolean(unavailableNights(db, id, { checkConflict: require('../../payments/utils/paymentEffectDeps').checkConflict }));
}

// specs/payments/reservation-payment-ledger.md rule 16 — the accommodation of the stored pre-arrival schedule:
// acompte + solde minus the tourist tax they carry (none when it is collected on arrival). The ceiling
// of the acompte the stored ledger names, the one the save refuses beyond.
function storedAccommodationPreArrivalOf(row) {
  if (!row || !row.id) return null;
  let taxOnArrival = Number(row.touristTaxInComplement || 0) === 1;
  try {
    const { taxOnArrivalSql } = require('../../pricing/utils/touristTaxFreeze');
    const hit = db.prepare(`SELECT ${taxOnArrivalSql(db)} AS onArrival FROM reservations r WHERE r.id = ?`).get(Number(row.id));
    if (hit) taxOnArrival = Boolean(hit.onArrival);
  } catch { /* the stored flag decides */ }
  const preArrival = Number(row.depositAmount || 0) + Number(row.balanceAmount || 0);
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 27 — the added guests' tax rides the complement, not this money.
  const taxHeld = Number(row.touristTaxTotal || 0) - Number(row.touristTaxAddedGuestsAmount || 0);
  return round2(Math.max(0, preArrival - (taxOnArrival ? 0 : taxHeld)));
}

// specs/sas/mid-stay-notes.md §4.3 — the two note actions carried by the payment PATCH. Business
// failures (nothing left to collect on that key, complement already settled…) are 409s carrying
// their code, so the fiche can show the reason and reload a fresh state.
function applyMidStayNoteActions(reservationId, body) {
  const settle = body.settleMidStayNote;
  const cancel = body.cancelMidStayNote;
  // specs/sas/adjustable-complement-amounts.md §3.4 — editing a note in place: same transactional
  // contract, same error codes.
  const adjust = body.adjustMidStayNote;
  if (!settle && !cancel && !adjust) return null;
  try {
    // Rule 22 — the dialog sends the ticked keys and the remainder it opened on; the amounts are
    // derived here against the stored remainder (the fiche was saved first), never taken from the client.
    if (settle) {
      const row = model.getRow(reservationId) || {};
      const { items } = planMidStayNote({
        opening: settle.opening, current: storedMidStayLines(row.endOfStayComplementDetail), checkedKeys: settle.checkedKeys,
      });
      model.settleMidStayNote(reservationId, { items, cash: Boolean(settle.cash) });
    }
    if (cancel) model.cancelMidStayNote(reservationId, cancel.id);
    if (adjust) {
      model.adjustMidStayNote(reservationId, {
        id: adjust.id, total: adjust.total, paidDate: adjust.paidDate, cash: adjust.cash,
      });
    }
    return null;
  } catch (err) {
    if (err && err.code === 'NOTE_NOT_FOUND') return { status: 404, body: { error: err.message, code: err.code } };
    if (err && err.code) return { status: 409, body: { error: err.message, code: err.code } };
    throw err;
  }
}

const model = reservationsModel;

// "Empty platform" must never be persisted. The data invariant is: every reservation
// either belongs to a platform (Airbnb, Booking, etc.) or is 'direct'. NULL / '' /
// whitespace-only are normalised to 'direct' on every save. Spec:
// specs/linen/bed-config-in-linen-card.md §10 hotfix follow-up #4 (2026-06-05). The schema
// already declares DEFAULT 'direct' on the `platform` column; this coercion catches the
// case where the client sends an explicit empty string AND backfills any pre-existing
// NULL/'' rows via a paired migration at boot.
// specs/tech/reservations-backend-mvc.md rule 20 — a client that does not exist reaches the foreign key: told apart from
// any other constraint here, and answered as a stay with no client.
const CLIENT_REQUIRED = { error: 'Un client est requis pour enregistrer la réservation.', code: 'CLIENT_REQUIRED' };

function unknownClient(err, clientId) {
  if (!err || err.code !== 'SQLITE_CONSTRAINT_FOREIGNKEY') return false;
  const id = positiveId(clientId);
  return Boolean(id) && !db.prepare('SELECT 1 FROM clients WHERE id = ?').get(id);
}

function normalisePlatform(platform) {
  if (platform == null) return 'direct';
  const trimmed = String(platform).trim();
  return trimmed === '' ? 'direct' : trimmed;
}

// Reservation number override (specs/reservations/reservation-number-and-search.md §3 rules 3-4): a non-empty value
// must be unique among reservations. Returns a 400 body when it collides, else null. An empty/undefined
// value is always OK (the model keeps the existing number or generates a fresh one).
function reservationNumberOverrideError(value, exceptId) {
  const override = value !== undefined && value !== null ? String(value).trim() : '';
  if (!override) return null;
  if (model.isReservationNumberTaken(override, exceptId)) {
    return { error: 'Ce numéro est déjà utilisé par une autre réservation.', code: 'RESERVATION_NUMBER_TAKEN' };
  }
  return null;
}

// specs/pricing/tariff-recipes.md §3.4 rule 20bis — the maximum stay, mirror of MIN_NIGHTS: same
// 409-with-code + force-override contract, same iCal exemption.
// specs/options/non-card-option-served-persons.md rules 20-23 — which typed counts no longer match the party
// or the stay being saved. `stored` is the row they were typed against, absent on a fresh fiche.
function alertsForQuote(quote, body, requestLines, stored) {
  return typedCountAlerts({
    quoteLines: quote.optionLines,
    requestLines,
    persons: partyOf(body),
    nights: Number(quote.nights) || 0,
    storedPersons: stored ? partyOf(stored) : null,
    storedNights: stored ? nightsOf(stored) : null,
  });
}

function maxNightsErrorPayload(quote) {
  return {
    error: `Cette réservation comporte ${quote.nights} nuit(s), au-delà du maximum autorisé (${quote.requiredMaxNights}).`,
    code: 'MAX_NIGHTS',
    requiredMaxNights: quote.requiredMaxNights,
    nights: quote.nights,
    maxNightsRules: quote.maxNightsRules,
  };
}

// specs/pricing/tariff-recipes.md §3.4 rule 23 — a changeover breach is refused with the same
// 409-with-code + force-override contract as MIN_NIGHTS. iCal imports never go through these
// handlers, so a platform booking that violates the constraint still imports (rule 24).
function changeoverErrorPayload(quote) {
  const parts = [];
  if (quote.changeoverArrivalBreached) parts.push(`une arrivée le ${quote.requiredArrivalDayLabel}`);
  if (quote.changeoverDepartureBreached) parts.push(`un départ le ${quote.requiredDepartureDayLabel}`);
  return {
    error: `Ces dates imposent ${parts.join(' et ')}.`,
    code: 'CHANGEOVER',
    requiredArrivalWeekday: quote.requiredArrivalWeekday,
    requiredDepartureWeekday: quote.requiredDepartureWeekday,
    requiredArrivalDayLabel: quote.requiredArrivalDayLabel,
    requiredDepartureDayLabel: quote.requiredDepartureDayLabel,
  };
}

// specs/linen/bed-config-in-linen-card.md §3 rule 7 — true iff at least one optionId in the list
// maps to a `countsAsBedLinen = 1` row in `options`. Used by create + update to gate the
// bed-counts coercion: if the saved reservation has no bed-linen contract, `singleBeds /
// doubleBeds / babyBeds` are forced to 0 before insert/update (the values would never
// contribute to the laundry aggregation anyway — the SQL in `laundryModel.js` requires a
// flagged option). The query is tiny (option list ≤ ~10) so a single `IN` round-trip
// is fine.
// Rule 82 — an automatic option the quote bills (the engine derives it from the stay's times) that the stay does not store yet:
// the save writes the lines, so the line is stored with the price it is billed at.
function hasUnstoredAutoOption(storedOptionIds, quote) {
  const stored = new Set(storedOptionIds);
  return (quote.optionLines || []).some((line) => line.autoOptionType && !line.isCustom && !stored.has(Number(line.optionId)));
}

// Rule 30 (owner 2026-11-15) — a sale writes the lines it sells and the stay's stored ones, never an engine-derived line the stay does not hold (its money
// is not in the pinned figures either: the base carries it too).
// `kept`: the auto types a named gesture sells itself — the guest app's arrival-time change keeps `early_check_in` (specs/guest-app/guest-app-arrival-time.md rule 14).
function withoutUnstoredAutoLines(quote, storedOptionIds, kept = []) {
  const stored = new Set(storedOptionIds);
  const keep = (line) => !(line.autoOptionType && !line.isCustom && !line.newLine && !stored.has(Number(line.optionId)) && !kept.includes(line.autoOptionType));
  return { ...quote, optionLines: (quote.optionLines || []).filter(keep) };
}

// Rule 102 — the fiche lock, the window and the sale read one moment: the stay clock's, at the gesture's `now`.
// A stay with no readable arrival date has not started (the lock's own reading): it is never refused for that.
function stayStartedNow(id) {
  try {
    const phase = stayClockModel.create(db).phaseForReservation(Number(id), stayClockModel.gestureNow());
    return Boolean(phase && phase.started);
  } catch (err) {
    if (err.code === 'STAY_CLOCK_INVALID') return false;
    throw err;
  }
}

// The save writes the extras lines of a stay whose departure is not over (a locked fiche only inside its mid-stay window).
function stayIsOpenForLines(id, pastReservationLocked, midStayWindow) {
  const phase = stayClockModel.create(db).phaseForReservation(id, stayClockModel.gestureNow());
  return Boolean(phase) && phase.phase !== 'after' && (!pastReservationLocked || Boolean(midStayWindow));
}

function hasBedLinenOption(reservationOptions) {
  if (!Array.isArray(reservationOptions) || reservationOptions.length === 0) return false;
  const ids = reservationOptions
    .map((ro) => Number(ro && ro.optionId))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (ids.length === 0) return false;
  const placeholders = ids.map(() => '?').join(',');
  const row = db.prepare(
    `SELECT 1 FROM options WHERE id IN (${placeholders}) AND countsAsBedLinen = 1 LIMIT 1`,
  ).get(...ids);
  return Boolean(row);
}

// specs/reservations/domain-privatization.md — a refusal of the stay a plugin composes, as the saves answer it.
const compositionRefusalBody = ({ error, code, field, refusals }) => ({
  error, code, ...(field ? { field } : {}), ...(refusals ? { refusals } : {}),
});

// specs/reservations/domain-privatization.md rules 9, 10 — the plugin's refusal of the dates of a composed reservation (every property judged), as the saves answer it.
const availabilityRefusalBody = ({ error, code, details }) => ({ error, code, details });

// Shared capacity/bed validation for create & update. Returns an error string or null.
// The guest rule itself lives in utils/capacity.js — ONE total (adults + children + teens ≤
// maxGuests) plus a separate baby allowance (specs/reservations/property-capacity-single-total.md §3).
// `forceCapacity` lifts the guest guard (a platform stay's `capacityJudged: false` lifts it too); `forceBeds` is the operator's « Forcer l'enregistrement »,
// which lifts the beds guard as well (specs/reservations/composed-stay-solo-parity.md rule 7).
function checkCapacity({
  propertyId, adults, children, teens, babies, singleBeds, doubleBeds, forceCapacity, forceBeds = false,
}) {
  const property = model.getPropertyCapacity(propertyId);
  if (!property) return null;

  if (!forceCapacity) {
    const breach = checkGuestCapacity(property, { adults, children, teens, babies });
    if (breach) return breach.message;
  }
  if (forceBeds) return null;
  if (singleBeds !== null && singleBeds !== undefined && singleBeds !== '' && Number(singleBeds) > Number(property.singleBeds || 0)) {
    return `Le nombre de lits simples (${singleBeds}) dépasse la capacité du logement (${property.singleBeds || 0}).`;
  }
  if (doubleBeds !== null && doubleBeds !== undefined && doubleBeds !== '' && Number(doubleBeds) > Number(property.doubleBeds || 0)) {
    return `Le nombre de lits doubles (${doubleBeds}) dépasse la capacité du logement (${property.doubleBeds || 0}).`;
  }
  return null;
}

function guestCapacityBreachOf(propertyId, { adults, children, teens, babies }) {
  const property = model.getPropertyCapacity(propertyId);
  return property ? checkGuestCapacity(property, { adults, children, teens, babies }) : null;
}

// Baby-bed count + availability check. Returns an error string or null.
function checkBabyBeds({ propertyId, startDate, endDate, children, babies, babyBeds, excludeId, stockPropertyIds = null }) {
  const childrenCount = Number(children || 0);
  const babiesCount = Number(babies || 0);
  const babyBedsCount = Number(babyBeds || 0);
  if (babyBedsCount > 0 && babiesCount + childrenCount === 0) {
    return 'Un lit bébé demande au moins un bébé ou un enfant dans le groupe.';
  }
  const babyAvailable = model.getBabyBedAvailability(stockPropertyIds && stockPropertyIds.length ? stockPropertyIds : propertyId, startDate, endDate, excludeId);
  if (babyBedsCount > babyAvailable) {
    return cotsRefusal(babyAvailable);
  }
  return null;
}

// Insert quote resource lines with per-resource availability. Returns { error, status } or null.
function insertResourceLines(reservationId, quote, { propertyId, startDate, endDate, excludeId, carried = null }) {
  for (const rr of quote.resourceLines || []) {
    const resource = model.getResourceById(rr.resourceId);
    if (!resource) return { status: 400, body: { error: `Ressource introuvable (id=${rr.resourceId})` } };
    // specs/plugins/plugins-phase-3c-hourly-resources.md rule 4 — hours, and no stock check, for `per_hour` only.
    if (resource.priceType !== 'per_hour') {
      const reserved = model.getResourceReservedQuantity(rr.resourceId, startDate, endDate, excludeId);
      const available = Number(resource.quantity) - Number(reserved);
      if (Number(rr.quantity || 0) > available) {
        return { status: 409, body: { error: resourceRefusal(resource.name, available) } };
      }
    }
    const unitPrice = rr.unitPrice !== undefined ? Number(rr.unitPrice) : Number(resource.price || 0);
    const qty = Number(rr.quantity) || 1;
    const priceType = rr.priceType || resource.priceType || 'per_stay';
    model.insertResourceLine(reservationId, rr, unitPrice, qty, priceType, carried && carried.forLine(Number(rr.resourceId), rr));
  }
  return null;
}

// specs/plugins/plugins-phase-3c-hourly-resources.md rule 30 — sessions of the stay that use a resource more
// times at once than it exists are refused (409 `SESSIONS_OVERLAP`); so is a new session on a slot an
// external booking or another stay already holds (specs/resources/hourly-resource-quantity-and-sas-scheduling.md
// rule 28, 409 `RESOURCE_SLOT_TAKEN`). Answers and returns false.
// `judgeStored` judges the stay's own stored sessions too (a stay coming back from the set-aside, whose sessions held no slot);
// `alsoExcludeId` forgives one more stay's slots — its keeper (calendar-property-parity rule 34).
function refuseSessionConflict(res, resources, reservationId = null, { judgeStored = false, alsoExcludeId = null } = {}) {
  const conflict = firstSessionConflict(resources, (resourceId) => {
    try { return (db.prepare('SELECT quantity FROM resources WHERE id = ?').get(resourceId) || {}).quantity; } catch { return 1; }
  }, {
    occupiedOn: (resourceId, date) => resourceOtherUsesModel.occupiedOn({ resourceId, date, excludeReservationId: alsoExcludeId ? [reservationId, alsoExcludeId] : reservationId }),
    turnoverOf: (resourceId) => resourceOtherUsesModel.turnoverOf(resourceId),
    storedOf: (resourceId) => (judgeStored ? new Set() : new Set(resourceOtherUsesModel.storedSessions({ reservationId, resourceId })
      .map((s) => sessionKey(String(s.date).slice(0, 10), s.start, s.end)))),
  });
  if (!conflict) return true;
  res.status(409).json(sessionConflictError(conflict));
  return false;
}

// specs/resources/resource-hourly-scheduling.md rule 19 — a NEW session the fiche posts must be a placement the planning offers (opening hours, step, minimum, grid or chained),
// refused 400 `SESSION_OUT_OF_HOURS` rather than dropped by the quote; a stored session is kept as stored. Answers and returns false.
function refuseMisplacedSession(res, resources, reservationId = null) {
  const misplaced = sessionPlacement.firstMisplacedSession(resources, (resourceId) => resourceOtherUsesModel.placementSettings(resourceId), {
    occupiedOn: (resourceId, date) => resourceOtherUsesModel.occupiedOn({ resourceId, date, excludeReservationId: reservationId }),
    storedOf: (resourceId) => new Set(resourceOtherUsesModel.storedSessions({ reservationId, resourceId })
      .map((s) => sessionPlacement.keyOf(s))),
  });
  if (!misplaced) return true;
  res.status(400).json(sessionPlacement.refusalBody(misplaced));
  return false;
}

// specs/resources/resource-ignition-task.md rule 9 — a stay's bath session is not moved once its ignition time has passed or its « Démarrer »
// is ticked unless the operator confirms it (409 `SESSION_MOVE_LOCKED` first). The stored sessions and their ticks are the database's, never the posted ones. Answers and returns false.
function refuseLockedSessionMove(res, resources, reservationId, now = stayClockModel.gestureNow(), { confirmed = false, settle = true } = {}) {
  const storedOf = (resourceId) => resourceOtherUsesModel.storedSessions({ reservationId, resourceId });
  const moved = sessionMoveLock.firstLockedMoveOfLines(resources, {
    storedOf,
    heatUpOf: (resourceId) => {
      try { return (db.prepare('SELECT heatUpMinutes FROM resources WHERE id = ?').get(resourceId) || {}).heatUpMinutes; } catch { return 0; }
    },
    now,
  });
  // specs/guest-app/guest-bath-session-move.md rule 8 — the warning is answered by the confirmed save (`confirmHeatingMove: true`): it passes, and the
  // tick of the moved session follows its day.
  if (moved && !confirmed) {
    res.status(409).json(sessionMoveLock.refusalBody(moved));
    return false;
  }
  if (reservationId && settle) sessionMoveLock.settleTicks(resources, { storedOf });
  return true;
}

// specs/payments/reservation-refunds.md rule 34 — a save that brings the stay below what the guest already paid
// on the acompte and the solde is a trop-perçu: refused with its amount (409 `OVERPAID`) until the
// operator confirms (`forceOverpayment`), so the money received and the sale never diverge silently.
// A stay already over-collected can still be saved for anything else: only a save that ADDS to the
// trop-perçu is stopped.
function overpaymentIntroducedBy(reservationId, quote, overrides = {}) {
  const row = model.getRow(reservationId);
  if (!row) return null;
  // The stay as stored, re-priced: what it already held in excess before this save, and the drift between that price and
  // the posted fiche's (rule 76: the excess is the stored one plus what this edit adds).
  let replay = null;
  try {
    const stored = quoteStoredReservation(db, row, overrides);
    replay = stored && !stored.error ? stored : null;
  } catch {
    replay = null;
  }
  const received = readSplitReceived(db, reservationId);
  const autoComplementCents = replay ? Math.round(Number(replay.complementRoutedAmount || 0) * 100) : 0;
  const before = tropPercuCents(reservationId, { autoComplementCents }) / 100;
  const after = tropPercuCents(reservationId, {
    autoComplementCents, engineDriftCents: replay ? totalCentsOf(replay) - totalCentsOf(quote) : 0,
  }, 'asSaved') / 100;
  if (after <= before + 0.01) return null;
  const cashCents = cashNoteExcessCents(db, reservationId, { quote });
  const overpaymentMethod = refundMeansOf(row, round2(quote.complementCollectedExcessTtc), after, cashCents);
  const overpaymentLines = overpaymentLinesOf({
    row, capturedByPoste: model.capturedScheduleContribsByPoste(reservationId), quote, overpaymentTtc: after, received, complementCaptured: complementCapturedOf(row),
    // Computed before the write: the stored lines are still the ones the complement collected.
    complementLeft: Number(quote.complementCollectedExcessTtc) > 0 ? complementLeftOf(reservationId, quote, row) : {},
    leftover: leftOfStayOf(reservationId, row, quote),
  });
  const overpaymentCash = overpaymentMethod ? null : cashPartOf(overpaymentLines, after, cashCents);
  return {
    error: `Trop-perçu : ${formatCurrency(after)} déjà encaissés au-delà du nouveau total.`,
    code: 'OVERPAID',
    overpaymentTtc: after,
    overpaymentMethod,
    overpaymentLines,
    ...(overpaymentCash ? { overpaymentCash } : {}),
  };
}

// The live trop-perçu of the fiche being edited (rule 34): the preview re-priced with the payment state
// the save would use (the stored flags), against the stored payments. Returns the amount and its split
// by poste (rule 35), each poste carrying what it collected and what the save would now make it cost —
// the figures the fiche shows beside the alert, since its summary keeps a frozen tax the save recomputes.
function liveOverpayment(reservationId, engineInput) {
  const none = { overpaymentTtc: 0, overpaymentLines: [] };
  const row = model.getRow(reservationId);
  if (!row) return none;
  const depositDisabled = Boolean(engineInput.depositDisabled);
  const savedInput = {
    ...engineInput,
    depositPaid: depositDisabled ? false : Number(row.depositPaid || 0) === 1,
    balancePaid: Number(row.balancePaid || 0) === 1,
    complementPaid: Number(row.complementPaid || 0) === 1,
    // Rule 36 — the save prices a paid acompte or solde on its stored amount: so does this preview.
    ...(Number(row.depositPaid || 0) === 1 && !depositDisabled ? { depositAmount: row.depositAmount } : {}),
    ...(Number(row.balancePaid || 0) === 1 ? { balanceAmount: row.balanceAmount } : {}),
    // A collected complement stays at what was collected (frozen-complement-trusts-client rules 1-2): the
    // engine reads the excess it now holds from that amount.
    ...(Number(row.complementPaid || 0) === 1 ? { complementAmount: row.complementAmount } : {}),
    // The save prices the tax unpinned (performUpdate passes no freeze): mirror it, or the preview
    // would announce no trop-perçu where the save refuses one.
    freezeTouristTax: false,
  };
  const asSaved = quotePostProcessors.applySync({
    engineInput: savedInput, quote: calculateReservationQuote(savedInput), calculate: calculateReservationQuote,
  });
  if (!asSaved || asSaved.error) return none;
  // The posted fiche priced by today's engine counts the drift since the stay was sold as excess: report the stored figure,
  // plus only what this edit adds on top of what the stored stay already held (rule 9).
  let replayQuote = null;
  try {
    replayQuote = quoteStoredReservation(db, row);
  } catch {
    replayQuote = null;
  }
  const replay = replayQuote && !replayQuote.error ? replayQuote : null;
  const reported = tropPercuCents(reservationId, {
    autoComplementCents: replay ? Math.round(Number(replay.complementRoutedAmount || 0) * 100) : 0,
    engineDriftCents: replay ? totalCentsOf(replay) - totalCentsOf(asSaved) : 0,
  }, 'asSaved') / 100;
  // Loop t7 UI7-1 — the open obligation on a lowered paid line is owed whatever the draft types elsewhere: the dirty fiche
  // keeps the floor the stored one reads (storedOverpayment), or a platform stay's « Trop-perçu » vanishes until the save.
  // Loop t7 N7-1 — the floor is the part of it the save keeps (`syncLoweredObligations`: min(held, excess)): the note money no line claims.
  // A draft that absorbs a confirmed trop-perçu (the discount taken back) shows what the save leaves, not the obligation it closes.
  const keptOwed = Math.min(openLoweredCents(reservationId), paidLineJudgment.noteExcessCents(db, reservationId));
  const floored = Math.max(Math.round(reported * 100), keptOwed) / 100;
  return overpaymentResultOf(reservationId, row, asSaved, floored);
}

// The trop-perçu of a stay in cents through the one formula (rule 76); a stay the loader cannot read holds none.
function tropPercuCents(reservationId, context, basis = 'stored') {
  const ctx = overpaymentContext(db, reservationId, context);
  return ctx ? overpayment(ctx, { basis }).cents : 0;
}

// What a priced stay costs, in cents: its price and its tourist tax (the line totals of rule 74).
function totalCentsOf(quote) {
  return Math.round(Number(quote.finalPrice || 0) * 100) + Math.round(Number(quote.touristTaxTotal || 0) * 100);
}

// What the stored arrival complement carries on each poste beyond what the stay's complement now carries:
// the lines an edit took out of it (bed linen, a tourist tax that fell).
function complementLeftOf(reservationId, quote, row = model.getRow(reservationId)) {
  const stored = { options: 0, resources: 0, touristTax: 0 };
  const live = { options: 0, resources: 0, touristTax: 0 };
  const key = { option: 'options', resource: 'resources', tax: 'touristTax' };
  for (const line of model.buildArrivalComplementDetail(reservationId).detail || []) if (key[line.kind]) stored[key[line.kind]] += Number(line.amount || 0);
  for (const line of quote.complementDetailLines || []) if (key[line.kind]) live[key[line.kind]] += Number(line.amount || 0);
  const left = Object.fromEntries(Object.keys(stored).map((poste) => [poste, round2(Math.max(0, stored[poste] - live[poste]))]));
  // Rule 74: what the complement collected on a line beyond what the stay now carries on it, read from the lines it named and
  // its frozen split (a line the save took out is in the split, not in the stored lines any more).
  if (Number(row && row.complementPaid || 0) === 1) {
    const collected = postesLeft(db, reservationId, { scope: 'complement', quote });
    left.options = Math.max(left.options, collected.options);
    left.resources = Math.max(left.resources, collected.resources);
    if (Boolean(quote.touristTaxInComplement || quote.touristTaxCollectedOnArrival)) left.touristTax = Math.max(left.touristTax, collected.touristTax);
  }
  return left;
}

// The means a refund of this excess defaults to. Money a complement took « caisse interne » is off the books:
// the refund of its excess goes back the same way, so nothing is booked in the accounts (Adrien, 2026-10-29);
// the operator can change it.
// Loop t6 B6-2 — the same for a note paid in cash whose line was since offered, discounted or lowered (`cashNoteCents`, rule 104).
function refundMeansOf(row, complementExcess, overpaymentTtc, cashNoteCents = 0) {
  if (complementExcess > 0 && Number(row.complementPaidCash || 0) === 1 && overpaymentTtc <= complementExcess) return 'internal';
  return overpaymentTtc > 0 && Math.round(overpaymentTtc * 100) <= cashNoteCents ? 'internal' : null;
}

// The trop-perçu `overpaymentTtc` of a stay, with its refund means and its split by poste, the quote being
// the stay as it would be saved (or as it is stored).
// Loop t7 B7-3 (rule 112) — `overpaymentCash`, when cash notes took only part of it: that part is proposed « caisse interne », the rest after.
// Loop t9 B9-2 — what a direct stay's collected arrival complement collected per poste (its frozen split), in euros; null when not collected,
// adjusted (no split) or on a platform stay (its complement is a claim, `leftOfStayOf`).
function complementCapturedOf(row) {
  if (!row || !isDirectChannel(row.platform)) return null;
  if (Number(row.complementPaid || 0) !== 1 && Number(row.complementPaidCash || 0) !== 1) return null;
  const split = readComplementPaidSplit(row);
  if (!split) return null;
  return {
    accommodation: Number(split.accommodationCents || 0) / 100, options: Number(split.optionsCents || 0) / 100,
    resources: Number(split.resourcesCents || 0) / 100, touristTax: Number(split.taxCents || 0) / 100,
  };
}

function overpaymentResultOf(reservationId, row, quote, overpaymentTtc, { storedOnly = false } = {}) {
  const complementExcess = round2(quote.complementCollectedExcessTtc);
  const cashCents = overpaymentTtc > 0 ? cashNoteExcessCents(db, reservationId) : 0;
  const overpaymentMethod = refundMeansOf(row, complementExcess, overpaymentTtc, cashCents);
  const overpaymentLines = overpaymentLinesOf({
    row, capturedByPoste: model.capturedScheduleContribsByPoste(reservationId), quote, overpaymentTtc, received: readSplitReceived(db, reservationId),
    complementCaptured: complementCapturedOf(row),
    complementLeft: complementExcess > 0 && overpaymentTtc > 0 ? complementLeftOf(reservationId, quote, row) : {},
    leftover: overpaymentTtc > 0 ? leftOfStayOf(reservationId, row, quote, { storedOnly }) : {},
  });
  const overpaymentCash = overpaymentMethod ? null : cashPartOf(overpaymentLines, overpaymentTtc, cashCents);
  return { overpaymentTtc, overpaymentMethod, overpaymentLines, ...(overpaymentCash ? { overpaymentCash } : {}) };
}

// Rule 113 (loop t8 UI8-2) — the paid-line judgment's trop-perçu (a platform stay, whose formula does not see note money) with its lines,
// means and cash part, read from the stay the write left: the same split the ledger row's `refundPrefill` serves once it is confirmed.
function judgedOverpaymentOf(reservationId, quote, overpaymentTtc) {
  const row = model.getRow(reservationId);
  let stored = null;
  try {
    stored = quoteStoredReservation(db, row);
  } catch {
    stored = null;
  }
  const { overpaymentMethod, overpaymentLines, overpaymentCash } = overpaymentResultOf(
    reservationId, row, stored && !stored.error ? stored : quote, overpaymentTtc, { storedOnly: true },
  );
  return { overpaymentMethod, overpaymentLines, ...(overpaymentCash ? { overpaymentCash } : {}) };
}

// What left the stay since its money was collected, per poste (rule 74): each line against what the payments named on it, the
// quote being the stay as a save would store it. A stored stay is read against its own lines only: today's engine may price a
// line differently without any edit, which is no excess.
function leftOfStayOf(reservationId, row, quote, { storedOnly = false } = {}) {
  const left = postesLeft(db, reservationId, { scope: 'schedule', quote: storedOnly ? null : quote });
  // Loop t8 B8-5 — a platform stay's collected arrival complement is the establishment's money (`platformComplementClaims`): a line it
  // collected and that now charges less leaves that money on the line's poste, so its refund reverses the account the complement booked.
  if (!paidLineJudgment.platformComplementClaims(row)) return left;
  const complement = postesLeft(db, reservationId, { scope: 'complement', quote: storedOnly ? null : quote });
  return Object.fromEntries(Object.entries(left).map(([poste, euros]) => [poste, round2(euros + Number(complement[poste] || 0))]));
}

// Rule 23 — what the operator confirmed owing back when a paid line went down is held in the register of obligations, at the
// trop-perçu the save left (more only when this save is the confirmed one; a save that shrank it shrinks the obligation).
function syncLoweredObligations(reservationId, quote, { confirmed, lineDiscounts = null }) {
  const obligations = require('../../finance/models/refundObligationsModel');
  if (!obligations.ready()) return;
  const row = model.getRow(reservationId);
  if (!row) return;
  // Loop t5 A5-1 — the note money no line claims any more is the establishment's own receipt, on a platform stay too: it stays owed.
  const excess = Math.max(
    tropPercuCents(reservationId, { autoComplementCents: Math.round(Number(quote.complementRoutedAmount || 0) * 100) }),
    paidLineJudgment.noteExcessCents(db, reservationId, lineDiscounts),
  );
  const held = obligations.openAmountFor(reservationId, 'lineLowered');
  const { owedCents } = owedOnLineLowered({ overpaymentCents: excess, alreadyOwedCents: held });
  // Loop t5 S5-2 — a confirmed save that SHRANK the excess shrinks the obligation too: what stays owed is never above what was received beyond the total.
  obligations.trimLowered(reservationId, Math.min(held, excess) + (confirmed ? owedCents : 0));
}

// What the register still holds as owed on lowered paid lines (rule 23): money the fiche shows and refunds even when the stay's
// trop-perçu reads 0 (a platform stay whose establishment-collected note no line claims any more, loop t5 A5-1 / t6 UI6-5).
function openLoweredCents(reservationId) {
  const obligations = require('../../finance/models/refundObligationsModel');
  return obligations.ready() ? obligations.openAmountFor(reservationId, 'lineLowered') : 0;
}

// The same, for a fiche read from the database (a locked fiche shows the stored ledger): measured against the STORED price and
// what was collected (rule 8), the engine only splitting it by poste.
function storedOverpayment(reservationId) {
  const row = model.getRow(reservationId);
  if (!row || row.kind !== 'reservation') return null;
  const quote = quoteStoredReservation(db, row);
  if (!quote || quote.error) return null;
  // Loop t6 UI6-5 — the larger of the trop-perçu and the open obligation: the same money when both exist (rule 23).
  const stored = Math.max(
    tropPercuCents(reservationId, { autoComplementCents: Math.round(Number(quote.complementRoutedAmount || 0) * 100) }),
    openLoweredCents(reservationId),
  );
  return overpaymentResultOf(reservationId, row, quote, stored / 100, { storedOnly: true });
}

// A refusal raised inside the creation transaction: thrown to roll the whole write back, then answered
// as the HTTP error it carries.
class CreationRefused extends Error {
  constructor(refusal) {
    super(refusal.body && refusal.body.error);
    this.refusal = refusal;
  }
}

// ── Handlers ─────────────────────────────────────────────────────────────

function suggestBeds(req, res) {
  const propertyId = positiveId(req.body.propertyId);
  if (!propertyId) return res.status(400).json({ error: 'propertyId requis' });
  // specs/tech/reservations-backend-mvc.md rule 20 — the party, as on the save.
  const partyRefusal = lineInputRefusal({ adults: req.body.adults, children: req.body.children, teens: req.body.teens });
  if (partyRefusal) return res.status(400).json(partyRefusal);
  const property = model.getPropertyBeds(propertyId);
  if (!property) return res.status(404).json({ error: 'Logement non trouvé' });

  const suggestion = suggestBedDistribution({
    adults: req.body.adults,
    children: req.body.children,
    teens: req.body.teens,
    maxSingleBeds: property.singleBeds,
    maxDoubleBeds: property.doubleBeds,
  });
  return res.json({
    ...suggestion,
    maxSingleBeds: Number(property.singleBeds || 0),
    maxDoubleBeds: Number(property.doubleBeds || 0),
  });
}

// « Calculer la commission » of the fiche (specs/platforms/booking-extranet-intake.md §4.1): the rule lives here,
// the client only shows the figure.
// specs/sas/mid-stay-notes.md rule 22 — the « Nouvelle note » total while the operator ticks and adds:
// the dialog prints `items` and `total`, it computes nothing.
function previewMidStayNote(req, res) {
  const { opening, current, checkedKeys, reservationId } = req.body || {};
  // specs/sas/mid-stay-notes.md rule 23 (D19): no arrival marked, a sale joins the ordinary balance, so the note says so.
  const id = ['number', 'string'].includes(typeof reservationId) ? Number(reservationId) : NaN;
  const arrivalNotMarked = Number.isInteger(id) && id > 0 && model.arrivalBaselineNotDue(id);
  res.json({ ...planMidStayNote({ opening, current, checkedKeys }), arrivalNotMarked });
}

function platformCommission(req, res) {
  const { platform, gross, payout, touristTax, acompteCommission, expectedNet } = req.body || {};
  const commission = statementCommission({ platform, gross, payout, touristTax, acompteCommission });
  // specs/payments/reservation-payment-ledger.md rule 26 — « Marquer reçu » asks for the transfer: the gap with
  // the expected net and the commission it implies are worded here, the form only prints them.
  const hasExpected = expectedNet !== undefined && expectedNet !== null && expectedNet !== '';
  // Review of #727 (H-a) — without a known commission there is no expected net: the transfer is typed,
  // and the commission it implies is proposed from the gross.
  if (!hasExpected && req.body && req.body.forMark) {
    const p = Number(payout);
    if (payout === '' || payout == null || !Number.isFinite(p) || p <= 0) {
      return res.status(400).json({ error: 'Virement reçu : montant requis.' });
    }
    const fmt = require('../utils/reservationLedger').formatEuros;
    return res.json({
      commission, gap: null, gapLabel: null,
      commissionLabel: commission != null && commission > 0 ? `Commission solde → ${fmt(commission)}` : null,
    });
  }
  if (hasExpected) {
    const p = Number(payout);
    if (payout === '' || payout == null || !Number.isFinite(p) || p <= 0) {
      return res.status(400).json({ error: 'Virement reçu : montant requis.' });
    }
    const gap = round2(Number(expectedNet) - p);
    const fmt = require('../utils/reservationLedger').formatEuros;
    // Never a commission without the gross it is computed from, nor when the gap is the tourist tax
    // (a stay priced under the earlier tax convention): a commission is not the explanation then.
    const taxLike = [touristTax, req.body.taxEstimate].map((v) => round2(v)).filter((v) => v > 0);
    const gapIsTax = taxLike.some((t) => Math.abs(Math.abs(gap) - t) < 0.01);
    const none = Math.abs(gap) < 0.005;
    return res.json({
      commission,
      gap,
      gapLabel: none ? null : `Écart : ${fmt(gap)} avec le net attendu${gapIsTax ? ' (le montant de la taxe de séjour)' : ''}`,
      commissionLabel: commission == null || !(commission > 0) || none || gapIsTax ? null : `Commission solde → ${fmt(commission)}`,
    });
  }
  if (commission == null) return res.status(400).json({ error: 'Total facturé et virement requis' });
  return res.json({ commission });
}

function list(req, res) {
  const { propertyId, clientId, from, to } = scalarQuery(req.query);
  // specs/design-system/ui-review-2026-10-19-operations.md rule 15 — the display name the calendar prints.
  // specs/reservations/domain-privatization.md rule 23 — a privatization lists « Domaine entier » as its property.
  const rows = withComposedPropertyLabel(db, model.list({ propertyId, clientId, from, to }))
    .map((row) => ({ ...row, platformDisplay: platformDisplay(row.platform) }));
  if (isReceptionOnly(req.user)) return res.json(toReceptionReservationList(rows));
  // `?view=occupancy` — the fiche's conflict checks and mini planning read nine fields of each stay of
  // the property, not the whole row (specs/tech/inte-performance.md rule 20).
  // A privatization's non-lead properties are held for its nights (domain-privatization rule 12): the hint sees them.
  if (req.query.view === 'occupancy') return res.json([...rows.map(toOccupancyRow), ...heldOccupancyRows(db, { propertyId, from, to })]);
  return res.json(rows);
}

// Live "jump to a reservation" search (specs/reservations/reservation-number-and-search.md §3). Matching + shaping
// happen in the model; the controller just forwards the query string.
function search(req, res) {
  res.json(withComposedPropertyLabel(db, model.search({ q: req.query.q })));
}

function occupiedDates(req, res) {
  const { propertyId } = req.params;
  const { from, to, excludeReservationId } = req.query;
  if (!propertyId || !from || !to) {
    return res.status(400).json({ error: 'propertyId, from, and to are required' });
  }
  // specs/pricing/establishment-closures.md rule 20 — real days, at most 750 apart.
  const rangeRefusal = checkPlanningRange(from, to);
  if (rangeRefusal) return res.status(rangeRefusal.status).json({ error: rangeRefusal.error, message: rangeRefusal.message });
  const reservations = model.getOccupiedReservations(propertyId, from, to, excludeReservationId);
  const occupiedFromReservations = buildOccupiedDatesFromReservations(reservations);
  const closures = establishmentClosuresModel.list({ propertyId, from, to });
  const closureDates = establishmentClosuresModel.expandClosuresToDates(closures, { from, to });
  const merged = Array.from(new Set([...occupiedFromReservations, ...closureDates])).sort();
  res.json(merged);
}

const { roundMoneyOrZero: round2 } = require('../../../shared/money');

/**
 * The arrival single payment, ready to render (specs/payments/single-payment-at-check-in.md §3.4 rule 16):
 * what was handed over, when, by what means, and which buckets it covered — with their amounts as
 * they stand now, so the operator sees what the collection paid for.
 */
function buildArrivalPaymentView(row) {
  const group = parseGroup(row.arrivalPaymentGroup);
  const label = {
    deposit: 'acompte', balance: 'solde', complement: 'complément',
    endOfStayComplement: 'complément de fin de séjour',
  };
  const amountOf = {
    deposit: row.depositAmount, balance: row.balanceAmount, complement: row.complementAmount,
    endOfStayComplement: row.endOfStayComplementAmount,
  };
  if (group) {
    // specs/sas/arrival-payment-detail-and-adjustment.md §3.1 — what the payment actually paid for. The
    // arrival complement's own itemisation is reused verbatim (offered lines included, so a geste
    // commercial stays visible at 0 €) rather than re-listed: one source for the SAS recap, the J-2
    // email and the fiche.
    const complementDetail = group.buckets.includes('complement')
      ? reservationsModel.buildArrivalComplementDetail(row.id, { includeOffered: true })
      : null;
    const detail = buildArrivalPaymentDetail(row, { buckets: group.buckets, complementDetail });
    const reduction = round2(row.arrivalPaymentReduction);
    const tip = round2(row.arrivalPaymentTip);
    // §3.2 — computed live from the lines, so the total the operator reads is always the sum of what
    // is printed above it, whatever a bucket did since the payment was recorded.
    const { floor } = resolveArrivalPaymentAdjustment({
      bucketsTotal: detail.bucketsTotal, accommodation: detail.accommodation, target: null,
    });
    return {
      at: group.at,
      total: round2(detail.bucketsTotal - reduction + tip),
      cash: group.cash === 1,
      means: group.cash === 1 ? 'Caisse interne' : 'CB / Chèque',
      covers: group.buckets.map((b) => ({
        bucket: b, label: label[b], amount: round2(amountOf[b]),
      })),
      lines: detail.lines,
      bucketsTotal: detail.bucketsTotal,
      accommodation: detail.accommodation,
      floor,
      reduction,
      tip,
    };
  }
  // specs/payments/single-payment-from-the-fiche.md rules 2-3 — no group yet: what could still be collected as
  // ONE payment. Fewer than two buckets is not an offer: the per-bucket buttons already cover it, and
  // calling a lone settlement « paiement unique » would be a lie.
  const collectible = collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }) });
  if (collectible.length < 2) return null;
  return {
    collectible: {
      total: roundMoneyStrict(collectible.reduce((sum, b) => sum + b.amount, 0)),
      buckets: collectible,
      // The earliest date the operator may pick — the collection cannot predate the booking.
      bookedAt: bookingDayOf(row.createdAt),
    },
  };
}

/**
 * specs/payments/single-payment-from-the-fiche.md §3.2-§3.3 — record (or undo) the single arrival payment
 * from the fiche. The date is the operator's and is validated here, BEFORE the transaction opens, so
 * a refused date never leaves a half-written payment behind.
 */
// specs/payments/mixed-method-payments.md — the single arrival payment with tender lines (`mode: 'split'`), and the
// settlements kept in step with every other mode.
function settleArrivalPayment(req, res) {
  const id = Number(req.params.id);
  const mode = String(req.body?.mode || '');
  const row = model.getRow(id);
  if (mode === 'adjust' && row && parseGroup(row.arrivalPaymentGroup)
    && paymentSettlementsModel.listForTarget(id, 'arrivalGroup', parseGroup(row.arrivalPaymentGroup).at).length > 0) {
    return res.status(409).json({ error: 'Ce paiement est réparti sur plusieurs moyens : modifiez-le plutôt.' });
  }
  if (mode !== 'split') {
    const capture = captureRes();
    settleArrivalPaymentCore(req, capture);
    if (capture.statusCode < 400) paymentSettlementsModel.sync(id);
    return res.status(capture.statusCode).json(capture.body);
  }
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'FORBIDDEN' });
  const collectible = collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }) });
  const dueCents = collectible.reduce((sum, b) => sum + Math.round(Number(b.amount) * 100), 0);
  if (dueCents > 0 && paymentSettlementService.toCents(req.body?.expectedAmountCents) !== dueCents) {
    return res.status(409).json({ error: 'Le montant à encaisser a changé. Rechargez la fiche.', code: 'AMOUNT_CHANGED' });
  }
  const prepared = paymentSettlementService.prepare({
    tenders: req.body?.tenders, dueCents, shortfall: req.body?.shortfall,
    reservationId: id, target: { kind: 'arrivalGroup', buckets: collectible.map((b) => b.bucket) },
  });
  if (dueCents > 0 && !prepared.ok) return res.status(prepared.status || 400).json({ error: prepared.error, field: prepared.field, ...(prepared.code ? { code: prepared.code } : {}) });

  const before = model.getRow(id);
  const capture = captureRes();
  settleArrivalPaymentCore({ ...req, body: { ...req.body, mode: prepared.allInternal ? 'cash' : 'card' } }, capture);
  if (capture.statusCode >= 400) return res.status(capture.statusCode).json(capture.body);
  const after = model.getRow(id);
  const group = parseGroup(after.arrivalPaymentGroup);
  const parts = paymentSettlementService.flippedParts(before, after);
  const target = group
    ? { kind: 'arrivalGroup', key: group.at, date: group.at }
    : { kind: 'bucket', key: parts[0] && parts[0].kind, date: parts[0] && after[`${parts[0].kind}PaidDate`] };
  const recorded = paymentSettlementService.record({
    reservationId: id, targetKind: target.kind, targetKey: target.key, paidDate: target.date || getTodayIsoDate(), prepared, parts,
  });
  if (!recorded.ok) {
    settleArrivalPaymentCore({ ...req, body: { mode: 'undo' } }, captureRes());
    paymentSettlementsModel.sync(id);
    return res.status(recorded.status).json({ error: recorded.error });
  }
  const detailed = model.getByIdWithDetails(id);
  return res.json({ arrivalPayment: buildArrivalPaymentView(detailed || model.getRow(id)), reservation: model.getRow(id) });
}

function settleArrivalPaymentCore(req, res) {
  const id = Number(req.params.id);
  const row = model.getRow(id);
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  // Fail-closed: the reception role never sees the stay amounts, so it never settles them either.
  if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'FORBIDDEN' });

  const mode = String(req.body?.mode || '');
  if (!['card', 'cash', 'undo', 'adjust'].includes(mode)) {
    return res.status(400).json({ error: 'Mode de règlement inconnu.' });
  }

  // specs/sas/arrival-payment-detail-and-adjustment.md §3.2 — what the guest ACTUALLY handed over. Not a
  // settlement: the buckets, their dates and their means are left exactly as they are; only the
  // réduction accordée (or the pourboire) is written, derived server-side and clamped to the
  // accommodation. `null` clears it.
  if (mode === 'adjust') {
    const raw = req.body?.total;
    const cleared = raw === null || raw === undefined || raw === '';
    const target = cleared ? null : Number(raw);
    if (!cleared && !Number.isFinite(target)) {
      return res.status(400).json({ error: 'Le total encaissé doit être un montant.' });
    }
    const before = round2(parseGroup(row.arrivalPaymentGroup)?.total);
    const resolved = model.setArrivalPaymentAdjustment(id, { target });
    if (!resolved) return res.status(400).json({ error: 'ADJUST_NO_GROUP' });
    const detailed = model.getByIdWithDetails(id);
    if (resolved.total !== before) {
      const gesture = resolved.reduction > 0
        ? ` (réduction ${historyMoney(resolved.reduction)})`
        : (resolved.tip > 0 ? ` (pourboire ${historyMoney(resolved.tip)})` : '');
      model.addHistoryEntry(id, 'update', [{
        field: 'arrivalPaymentAdjustment',
        label: "Total encaissé à l'arrivée",
        fromText: historyMoney(before),
        toText: `${historyMoney(resolved.total)}${gesture}`,
      }]);
    }
    return res.json({ arrivalPayment: buildArrivalPaymentView(detailed), reservation: model.getRow(id) });
  }

  let date;
  if (mode !== 'undo') {
    const checked = validateArrivalPaymentDate(req.body?.date, {
      today: getTodayIsoDate(),
      bookedAt: bookingDayOf(row.createdAt),
    });
    if (!checked.ok) return res.status(400).json({ error: checked.reason });
    date = checked.date;
    // Rule 68 (D20) — before the check-out the end-of-stay complement is not part of it: when it is all that
    // is left, the answer says why rather than « nothing to collect ».
    if (collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }) }).length === 0) {
      const eosOnly = collectibleArrivalBuckets(row, { endOfStayCollectible: true }).length > 0;
      const refusal = eosOnly ? endOfStayCollectRefusal(row, { today: getTodayIsoDate() }) : null;
      if (refusal) return res.status(refusal.status).json(refusal.body);
      return res.status(409).json({ error: 'Il n\'y a plus rien à encaisser sur cette réservation.' });
    }
  }

  // specs/payments/reservation-refunds.md rule 52 — the undo takes every bucket of the group back, and its réduction or pourboire.
  if (mode === 'undo') {
    const refusal = untickRefusal(row, arrivalUndoChanges(row), refundsModel.listByReservation(id));
    if (refusal) return res.status(refusal.status).json(refusal.body);
    // specs/payments/mixed-method-payments.md rule 43 — nor a split payment matched at the bank.
    const reconciled = paymentSettlementService.takeBackReconciledRefusal(row, arrivalUndoChanges(row));
    if (reconciled) return res.status(reconciled.status).json(reconciled.body);
  }
  const result = model.settleArrivalBuckets(id, { mode, date });
  const after = model.getRow(id);
  // The view itemises the payment, which needs the options / ressources of the fiche — `getRow`
  // carries only the reservation columns.
  const detailed = model.getByIdWithDetails(id);
  // specs/sas/arrival-departure-sas.md §3.7 — money decisions are always traceable.
  if (result.buckets.length > 0) {
    // specs/payments/single-payment-from-the-fiche.md rule 9 reading of 2026-11-10 (audit R44-RES-L2) — French amount, day, buckets.
    model.addHistoryEntry(id, 'update', mode === 'undo'
      ? [{ field: 'arrivalPayment', label: 'Paiement unique à l\'arrivée', fromText: `${historyMoney(result.total)} (${coveredText(result.buckets)})`, toText: 'annulé' }]
      : [{
        field: 'arrivalPayment',
        label: 'Paiement unique encaissé à l\'arrivée',
        fromText: null,
        toText: arrivalPaymentText({ total: result.total, cash: mode === 'cash', date, buckets: result.buckets }),
      }]);
  }
  return res.json({ arrivalPayment: buildArrivalPaymentView(detailed || after), reservation: after });
}

const ARRIVAL_BUCKET_FLAGS = {
  deposit: 'depositPaid', balance: 'balancePaid', complement: 'complementPaid', endOfStayComplement: 'endOfStayComplementPaid',
};

function arrivalUndoChanges(row) {
  const group = parseGroup(row.arrivalPaymentGroup);
  if (!group) return {};
  return Object.fromEntries([['arrivalPaymentGroup', null], ...group.buckets.map((bucket) => [ARRIVAL_BUCKET_FLAGS[bucket], 0])]);
}

// The amounts a save's adjustment fields would write on the two complements; blank = no adjustment.
function adjustedComplementChanges(body) {
  const changes = {};
  const read = (field, column) => {
    const value = body[field];
    if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value))) changes[column] = Math.max(0, round2(value));
  };
  read('complementAmountOverride', 'complementAmount');
  read('endOfStayComplementAmountOverride', 'endOfStayComplementAmount');
  return changes;
}

// Whether a save's complement adjustment differs from the stored one: absent = left alone, blank = none (as the model stores it).
function complementOverrideMoved(sent, stored) {
  if (sent === undefined) return false;
  const read = (value) => (value === null || value === '' || !Number.isFinite(Number(value)) ? null : round2(Math.max(0, Number(value))));
  return read(sent) !== read(stored ?? null);
}

// What a mark of the complement card collects: the merged card holds the end of stay still due (defer rules 6, 22).
function mergedComplementAmount(row) {
  const arrival = Number(row.complementAmount || 0);
  return isComplementDeferred(row) ? arrival + mergedEndOfStayAmount(row) : arrival;
}

// What a payment PATCH would write on the money `comptaCollected` reads (rule 52), computed ahead of any write.
function paymentPatchChanges(row, body, today) {
  const changes = {};
  if (body.depositPaid === false) changes.depositPaid = 0;
  if (body.balancePaid === false) changes.balancePaid = 0;
  const resolved = (paidInput, cashInput, prevPaid, prevCash) => resolveComplementPayment({ paidInput, cashInput, prevPaid, prevCash, today });
  if (body.complementPaid !== undefined || body.complementPaidCash !== undefined) {
    const { paid, cash } = resolved(body.complementPaid, body.complementPaidCash, row.complementPaid, row.complementPaidCash);
    Object.assign(changes, { complementPaid: paid, complementPaidCash: cash });
    if (markCarriesEndOfStay(row)) {
      Object.assign(changes, { endOfStayComplementPaid: paid, endOfStayComplementPaidCash: cash });
    }
  }
  if (body.endOfStayComplementPaid !== undefined || body.endOfStayComplementPaidCash !== undefined) {
    const { paid, cash } = resolved(body.endOfStayComplementPaid, body.endOfStayComplementPaidCash, row.endOfStayComplementPaid, row.endOfStayComplementPaidCash);
    Object.assign(changes, { endOfStayComplementPaid: paid, endOfStayComplementPaidCash: cash });
  }
  const { cancelMidStayNote: cancelled, adjustMidStayNote: adjusted } = body;
  if (cancelled || adjusted) {
    const notes = parseMidStayNotes(row.midStaySettledNotes)
      .filter((note) => !cancelled || Number(note.id) !== Number(cancelled.id))
      .map((note) => {
        if (!adjusted || Number(note.id) !== Number(adjusted.id)) return note;
        return {
          ...note,
          ...(adjusted.cash !== undefined ? { paidCash: adjusted.cash ? 1 : 0 } : {}),
          ...(adjusted.total === undefined || adjusted.total === null || adjusted.total === '' ? {} : { total: round2(adjusted.total) }),
        };
      });
    changes.midStaySettledNotes = JSON.stringify(notes);
  }
  return changes;
}

function storedHeadlineOf(row) {
  if (!row) return null;
  const { quoteHeadline, storedNetTotal, storedWithheldTax } = require('../../pricing/utils/quoteHeadline');
  let refundsBookTtc = 0;
  try { refundsBookTtc = Number(refundsModel.totalsByReservation(Number(row.id)).book || 0); } catch { refundsBookTtc = 0; }
  const midStay = storedMidStayLines(row.endOfStayComplementDetail).reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
  return quoteHeadline({
    finalPrice: row.finalPrice,
    touristTaxTotal: row.touristTaxTotal,
    touristTaxAddedGuestsAmount: row.touristTaxAddedGuestsAmount,
    platformTouristTaxWithheld: storedWithheldTax(row),
    endOfStayComplementTotal: row.endOfStayComplementAmount,
    midStayRemainingTotal: midStay,
    sejourNetTotal: storedNetTotal(row, { refundsBookTtc }),
  }, { isPlatform: !isDirectChannel(row.platform) });
}

function storedSummaryOf(row) {
  if (!row) return null;
  let refundsTotal = 0;
  try { refundsTotal = Number(refundsModel.totalsByReservation(Number(row.id)).book || 0); } catch { refundsTotal = 0; }
  return buildStoredSummary({
    row,
    db,
    vatRegime: vatRegimeModel.forRow(db, row),
    headline: storedHeadlineOf(row),
    refundsTotal,
    midStayRemaining: storedMidStayLines(row.endOfStayComplementDetail).reduce((sum, l) => sum + (Number(l.amount) || 0), 0),
  });
}

function soldePaidBeforeAcompte(reservationId) {
  const row = reservationId > 0 ? model.getRow(reservationId) : null;
  return Boolean(row) && Number(row.balancePaid || 0) === 1 && Number(row.depositPaid || 0) !== 1;
}

function getById(req, res) {
  const reservation = model.getByIdWithDetails(req.params.id);
  if (!reservation) return res.status(404).json({ error: 'Réservation non trouvée' });
  if (isReceptionOnly(req.user)) return res.json(toReceptionReservationView(reservation));
  // specs/payments/reservation-refunds.md §4.3 — the register + the still-refundable lines ride the fiche
  // payload, so opening the reservation needs no extra round-trip (and the reception view, which is
  // finance-stripped by construction, never sees them).
  const register = refundsController.buildRegister(Number(req.params.id), reservation);
  res.json({
    ...reservation,
    ...(register ? register.payload : {}),
    // specs/payments/single-payment-at-check-in.md §3.4 rule 16 — the single payment made at the door, shaped
    // for display: the fiche renders it and computes nothing (CLAUDE.md §6.0). `null` when the guest
    // paid the buckets separately, which is every reservation before this feature. The raw column
    // rides along untouched for the SAS, which re-reads it as the stored group.
    arrivalPayment: buildArrivalPaymentView(reservation),
    // specs/payments/direct-installments.md §4.3 — the plan of a direct reservation, ready to render.
    installmentPlan: installments.planFor(reservation.id),
    // specs/payments/reservation-payment-ledger.md rule 1 — the payments ledger, ready to render.
    ledger: ledgerFor({
      row: { ...model.getRow(reservation.id), cautionAmount: reservation.cautionAmount },
      overpayment: (() => { const over = storedOverpayment(reservation.id); return over ? { ttc: over.overpaymentTtc, lines: over.overpaymentLines, method: over.overpaymentMethod, cash: over.overpaymentCash || null } : null; })(),
    }),
    // Rule 39 — the headline of the sticky total bar, from the stored row: what the fiche shows while it
    // shows the stored ledger (rule 7), so the two never disagree.
    storedHeadline: storedHeadlineOf(model.getRow(reservation.id)),
    // Rule 44 — the money figures of the pricing summary, stored, for the same switch.
    storedSummary: storedSummaryOf(model.getRow(reservation.id)),
    // specs/payments/disable-deposit-per-reservation.md rule 13 — null while « Sans acompte » can be ticked.
    depositDisabledLockedReason: depositDisabledLockedReasonOf(reservation.id),
    // specs/payments/quote-full-or-installments.md rule 2 — the establishment asks no acompte: the fiche does not offer « Sans acompte ».
    generalDepositOff: isGeneralDepositOff(db),
    // guest-app rule 113 a (loop t6 A6-2) — the notes the fiche can neither adjust nor put back to the departure: { [noteId]: reason }.
    midStayNoteLocks: midStayNoteLocks(reservation.midStaySettledNotes),
    // specs/pricing/pricing-components.md rule 108 (loop t7 D7-1) — the offered paid lines whose money a refund gave back: the fiche does not offer to put them back.
    refundedLoweredLines: paidLineJudgment.refundedLoweredLines(db, reservation.id),
    // specs/sas/force-item-to-complement.md rule 20 — null while « Taxe de séjour en complément » can be switched on.
    touristTaxInComplementLockedReason: taxInComplementLockedReason(db, model.getRow(reservation.id)),
    // specs/plugins/plugins-phase-3b-neat.md rule 12 — what live plugins show on this stay (Neat: the
    // subscription chip and its actions), keyed by block, each shaped for display.
    pluginBlocks: reservationBlocks(reservation),
    // specs/reservations/terms-acceptance-record.md rules 21-22 — the CGV acceptance, ready to print.
    cgv: termsController.buildFicheBlock(reservation),
    // specs/plugins/plugins-phase-3a-online-payment.md rules 5, 18 — the payment buttons follow this, null
    // while no payment provider is ready.
    onlinePayment: paymentProviders.summary(),
    // specs/plugins/plugins-phase-3b-neat.md rule 22 — the options this stay carries that the catalogue now
    // hides (the insurance without Neat): the fiche draws them read-only.
    frozenOptions: insuranceOffer.frozenOptions(db, reservation.id),
    // specs/plugins/plugins-phase-3c-hourly-resources.md rule 18 — the same for the resources sold by the hour
    // while no plugin offers them.
    frozenResources: resourceOffer.frozenResources(db, reservation.id),
    // specs/sas/mid-stay-extras-on-locked-fiche.md rule 13 — the lock decided by the server: the fiche
    // renders it and derives nothing (CLAUDE.md §6.0).
    // specs/sas/lock-at-arrival-time-and-arrival-complement-lines.md rule 7 — what the arrival complement
    // contains, line by line, for the « Détail » of its row.
    arrivalComplementLines: model.arrivalComplementDetailOf(reservation).detail,
    editLock: (() => { const now = new Date(); return model.getEditLock(Number(req.params.id), { ...localNow(now), now }); })(),
    // specs/payments/payment-link-lifecycle.md rule 48 — an unpaid stay whose nights another stay holds: « Dates prises ».
    datesTaken: datesTakenMarker(db, { ...model.getRow(reservation.id) }),
    // specs/pricing/pricing-components.md rule 31 — the one read model of what the stay sold, embedded so opening the fiche needs no second request (`null` when the stored stay cannot be quoted).
    saleDetail: require('../../pricing/utils/extraSale').saleDetailOf(reservation.id),
    // Rule 46, reading of 2026-11-01 (review of #915) — null while « Transformer en devis » can be tried.
    convertToDevisLockedReason: require('../../devis/models/devisModel').convertToDevisLockedReason(reservation.id),
  });
}

function getHistory(req, res) {
  const reservation = model.getHistoryMeta(req.params.id);
  if (!reservation) return res.status(404).json({ error: 'Réservation non trouvée' });
  res.json(model.getHistory(req.params.id));
}

// An expired devis is re-quoted at the current tariffs, so its stored lines must NOT lock the preview
// (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 14). Unknown id → treated as expired: nothing to
// replay anyway.
function isDevisPricingExpired(devisId) {
  const row = db.prepare("SELECT validUntil FROM reservations WHERE id = ? AND kind = 'devis'").get(devisId);
  if (!row) return true;
  return isDevisExpired(row.validUntil, getTodayIsoDate());
}

// Does the payload keep the stay the tax was computed on — logement, dates and party?
function sameStayAsSold(stored, body) {
  if (!stored) return false;
  const num = (v) => Number(v || 0);
  return num(stored.propertyId) === num(body.propertyId)
    && String(stored.startDate) === String(body.startDate) && String(stored.endDate) === String(body.endDate)
    && num(stored.adults) === num(body.adults) && num(stored.children) === num(body.children)
    && num(stored.teens) === num(body.teens) && num(stored.babies) === num(body.babies);
}

// The engine's line facts of a stay for a save posting `postedLines`: a renamed free line reads its own facts under its new text (S13-1), a
// new line typed under the text of a line the save removes reads none of the removed line's (S16-3 b). Shared by the save and its preview.
function lineFactsForSave(reservationId, postedLines) {
  const facts = stayRepository.lineFacts(reservationId);
  if (!Array.isArray(postedLines) || postedLines.length === 0) return facts;
  const stored = model.customOptionTexts(reservationId);
  const renames = customTextChangesOf(reservationId, postedLines);
  const renamed = renames.length === 0 ? facts : renamedCustomLineFacts(facts, renames, new Map(stored.map((line) => [Number(line.id), line.lineId])));
  return withoutRemovedLineFacts(renamed, postedLines, stored);
}

// The custom lines of a fiche whose NAME alone differs from the stored one: [{ id, from, to }].
function customTextChangesOf(reservationId, postedLines) {
  if (!Array.isArray(postedLines) || postedLines.length === 0) return [];
  const stored = new Map(model.customOptionTexts(reservationId).map((line) => [Number(line.id), String(line.description || '')]));
  return (Array.isArray(postedLines) ? postedLines : [])
    .filter((line) => line && stored.has(Number(line.customOptionId)))
    .map((line) => ({ id: Number(line.customOptionId), from: stored.get(Number(line.customOptionId)), to: String(line.description || '').trim() }))
    .filter((change) => change.to && change.to !== change.from);
}

// The warnings of the pricing summary (`fichePricingNotices`): the commission entered against what the
// platform is configured at, and a tourist tax the engine no longer prices as the fiche stored it.
function pricingNoticesOf({ quote, body, storedRow }) {
  const notices = [];
  const stale = touristTaxStale({ quote, storedRow });
  if (stale) notices.push(stale);
  const platform = String(body.platform || '');
  if (platform && platform.toLowerCase() !== 'direct') {
    const configured = db.prepare('SELECT name, commissionPercent FROM platforms WHERE lower(name) = lower(?)').get(platform) || {};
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
      rules: db.prepare('SELECT * FROM pricing_rules WHERE propertyId = ? ORDER BY startDate').all(propertyId),
      property: db.prepare('SELECT extraGuestPrice FROM properties WHERE id = ?').get(propertyId) || {},
      grid: propertiesModel.platformPrices(propertyId),
      tariffChangedSinceBooking: getTariffJournal().hasEventAfter(propertyId, bookingDate),
    }),
  });
}

// specs/payments/disable-deposit-per-reservation.md rule 13 — « Sans acompte » as the save and the live quote apply it on
// a stored reservation: refused (0) when the stored acompte was collected by a payment link.
function depositDisabledOf(reservationId, requested) {
  if (!requested) return 0;
  return depositDisabledLockedReasonOf(reservationId) ? 0 : 1;
}

// Rule 13 — why the fiche cannot offer « Sans acompte »: the fiche greys the switch and says so.
function depositDisabledLockedReasonOf(reservationId) {
  return Number(reservationId) > 0 && ledgerLinks.acompteHeldByLink(db, reservationId) ? 'collected-by-link' : null;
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
  // specs/tech/reservations-backend-mvc.md rule 19 — the money the save would refuse, refused here too.
  const financeError = validateStayFinance(req.body, quotedStored);
  if (financeError) return res.status(400).json(financeErrorBody(financeError));

  // Rule 15 — the numbers of the lines and the party, before anything reads them.
  const inputRefusal = lineInputRefusal(req.body, quotedRowId > 0 ? bookingLinesModel.getStoredTypedCounts(quotedRowId) : {}, quotedStored);
  if (inputRefusal) return res.status(400).json(inputRefusal);
  const quotedRow = quotedRowId > 0 ? db.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(quotedRowId) : null;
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
    if (!db.prepare('SELECT 1 FROM properties WHERE id = ?').get(propertyId)) return res.status(404).json({ error: 'Logement non trouvé' });
    db.ensureDefaultTimedOptionsForProperty(propertyId);
  }

  const reservationId = Number(req.body.reservationId || 0);
  // Rule 94 reading (loop t14 S14-1) — the fiche of a stay (stored or new) numbers a repeated free label as its save will, so a new
  // « Bois » beside a stored one is priced as « Bois (2) » without the stored line's facts (`withTypedCustomTitles` keeps the typed text).
  // A devis too (loop t15 S15-3): its write numbers them the same way.
  const previewCustomOptions = numberedCustomLinesOf(reservationId, req.body.customOptions);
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
  // specs/platforms/platform-host-statement-and-commission-vat.md rule 2 — the lines the statement's options imply, shown before they are saved.
  const statementOptions = settleStatementOptions(engineInput, req.body.platformOptionsAmount);
  if (!gateInsurance(res, engineInput, reservationId > 0 ? reservationId : devisId)) return;
  let quote = calculateReservationQuote(engineInput);
  // The insurance price a plugin sets (specs/plugins/plugins-phase-3b-neat.md rule 2): the live preview may
  // call out and warms the cache the save then reads, so the fiche announces what the save will bill.
  quote = await quotePostProcessors.applyLive({ engineInput, quote, calculate: calculateReservationQuote });
  if (quote.error) return res.status(quote.status || 400).json({ error: quote.error });
  // specs/pricing/pricing-components.md §3 rule 15 — the fiche prints one VAT line per rate, ready to render.
  quote.vatByRate = vatByRateOf(quote);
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
  if (reservationId > 0) {
    const row = model.getRow(reservationId);
    if (row) quote.checkoutComplement = buildLiveCheckoutComplement({ row, quote });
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
  const nameOf = (id) => (db.prepare('SELECT name FROM properties WHERE id = ?').get(id) || {}).name || '';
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

// The lines a preview prices, routed as the save will route them (S14-3): on a locked fiche whose window is open, each line keeps its stored
// routing and a new line takes the window's — the very pins `enterMidStayExtrasWindow` lays on the save's body. An admin unlock skips the window,
// as it does on the save.
function previewRoutedLines(req, reservationId, customOptions) {
  const lines = {
    options: req.body.selectedOptions, resources: req.body.selectedResources, customOptions, autoOptionsInComplement: req.body.autoOptionsInComplement,
  };
  if (!(reservationId > 0) || pastUnlockRequested(req)) return lines;
  const { today, nowTime } = localNow(stayClockModel.gestureNow());
  const window = midStayWindowRouting(reservationId, today, nowTime);
  if (!window) return lines;
  pinStoredRouting(lines, model.getStoredRouting(reservationId), window.toArrival);
  // Loop t15 S15-2 — and on the save's engine baseline: a late guest's unpaid arrival line raised at the door stays in the arrival complement.
  const { engineBaseline } = midStayWindowBaselines(reservationId, window, {
    options: lines.options, resources: lines.resources, customOptions: lines.customOptions,
  });
  return { ...lines, windowEngineInputs: { arrivalExtrasBaseline: engineBaseline } };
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

/**
 * Per-reservation unlock of the past-reservation lock (specs/settings/settings-rationalization.md rule 17a).
 * An admin's request carrying `unlockPast: true` (or `?unlockPast=1`, for a DELETE without body)
 * lifts the lock for that request only — the fiche asked for it after an explicit « Déverrouiller ».
 * Any other role, or no flag, keeps the lock: the server stays authoritative.
 */
function pastUnlockRequested(req) {
  if (!userHasRole(req.user, ADMIN)) return false;
  return (req.body && req.body.unlockPast === true)
    || (req.query && String(req.query.unlockPast) === '1');
}

function createStay(req, res) {
  // specs/tech/reservations-backend-mvc.md rule 20 — the shape of the fields, before anything reads them.
  const shapeRefusal = stayShapeRefusal(req.body);
  if (shapeRefusal) return res.status(400).json(shapeRefusal);
  // Rules 3, 5-8 of domain-privatization — a body that composes a stay is normalized and judged by its plugin before anything reads it.
  const judged = staySeams.judge(req.body, null);
  if (judged.refusal) return res.status(judged.refusal.status).json(compositionRefusalBody(judged.refusal));
  req.body = judged.body;
  const unavailable = staySeams.availabilityRefusal(req.body, null);
  if (unavailable) return res.status(unavailable.status).json(availabilityRefusalBody(unavailable));
  const composedStay = Boolean(req.body.stayComposition);
  const financeError = validateStayFinance(req.body);
  if (financeError) return res.status(400).json(financeErrorBody(financeError));

  // specs/tech/reservations-backend-mvc.md rule 15 — the numbers of the lines and the party, before anything reads them.
  const inputRefusal = lineInputRefusal(req.body);
  if (inputRefusal) return res.status(400).json(inputRefusal);

  // specs/tech/reservations-backend-mvc.md rule 11 — sound dates before any pricing or availability check.
  const datesRefusal = stayDatesRefusal(req.body.startDate, req.body.endDate);
  if (datesRefusal) return res.status(400).json(stayDatesRefusalBody(datesRefusal));
  const itemsRefusal = stayItemDatesRefusal({
    options: req.body.options, resources: req.body.resources, startDate: req.body.startDate, endDate: req.body.endDate,
  });
  if (itemsRefusal) return res.status(400).json(stayDatesRefusalBody(itemsRefusal));

  // specs/tech/reservations-backend-mvc.md rule 10 — refused here rather than by the NOT NULL constraint (a 500).
  if (!req.body.clientId) {
    return res.status(400).json({ error: 'Un client est requis pour créer la réservation.', code: 'CLIENT_REQUIRED' });
  }

  // Reservation number override collision guard (specs/reservations/reservation-number-and-search.md §3 rule 4).
  const numberError = reservationNumberOverrideError(req.body.reservationNumber, null);
  if (numberError) return res.status(400).json(numberError);

  // Data invariant: never persist an empty platform — see `normalisePlatform`.
  req.body.platform = normalisePlatform(req.body.platform);

  // specs/tech/reservations-backend-mvc.md rule 9 — a stay posted without times takes the PROPERTY's
  // defaults, never the model's 15:00 / 10:00 fallback: the engine prices an early arrival or a late
  // departure against those defaults, so a 16:00 property stored at 15:00 billed an « Arrivée
  // anticipée » on its first re-save.
  if (req.body.propertyId && (!req.body.checkInTime || !req.body.checkOutTime)) {
    const defaultTimes = model.getPropertyDefaultTimes(req.body.propertyId) || {};
    if (!req.body.checkInTime) req.body.checkInTime = defaultTimes.checkInTime;
    if (!req.body.checkOutTime) req.body.checkOutTime = defaultTimes.checkOutTime;
  }

  // Rule 94 (loop t14 S14-2) — two free lines of one label are numbered at creation too: each keeps its own discount and payment.
  numberRepeatedCustomLabels(0, req.body);

  // Rule 2 of specs/platforms/platform-host-statement-and-commission-vat.md may add a free line: it needs an array to land in.
  if (hasStatementOptions(req.body) && !Array.isArray(req.body.customOptions)) req.body.customOptions = [];
  // specs/resources/per-person-equipment.md rule 20 — the equipment of the stay's sessions is one option line moved by the server, by delta, from the counts typed on them.
  const equipmentLines = sessionEquipment.managedLines(db, req.body, { reservationId: null });
  if (equipmentLines.error) return res.status(400).json({ error: equipmentLines.error, code: 'EQUIPMENT_INVALID' });
  const {
    propertyId, clientId, startDate, endDate, adults, children, teens, babies,
    singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime,
    forceMinNights, forceMaxNights, forceCapacity, forceChangeover, forceTypedCounts,
    options: rawReservationOptions, customOptions: reservationCustomOptions, resources: reservationResources,
  } = req.body;

  // Server-side enforcement of property option defaults (specs/devis/devis-pdf-and-tourist-tax-fixes.md
  // §3.3 rule 13). Idempotent merge — defaults that are already in the payload stay untouched.
  // Symmetric with `devisModel.create` so both surfaces respect the contract regardless of which
  // client surface (UI form, raw API, future flow) issued the request.
  const optionsWithDefaults = (() => {
    // Multi-property-stays rule 17 — a composed stay merges no default of its lead property: its option groups are per property.
    if (!propertyId || composedStay) return rawReservationOptions || [];
    const defaults = propertyOptionDefaultsModel.listForProperty(Number(propertyId));
    if (!defaults || defaults.length === 0) return rawReservationOptions || [];
    const existing = new Set((rawReservationOptions || []).map((o) => Number(o.optionId)));
    const toAdd = defaults
      .filter((d) => !existing.has(Number(d.optionId)))
      .map((d) => ({ optionId: Number(d.optionId), quantity: 1, ...(d.countsAsBathrobe ? { countFollowsParty: 1 } : {}) }));
    return [...(rawReservationOptions || []), ...toAdd];
  })();
  // A property default never adds the insurance while it is not offered (phase 3b rule 5); a payload
  // that asks for it keeps it, and the gate below refuses it.
  const askedInsurance = (rawReservationOptions || []).some((o) => Number(o.optionId) === insuranceOffer.insuranceOptionId(db));
  const reservationOptions = askedInsurance ? optionsWithDefaults : insuranceOffer.dropInsurance(db, optionsWithDefaults);

  // BABY BEDS are exempt from the bed-linen invariant below (specs/linen/bed-config-in-linen-card.md §10
  // follow-up 2026-06-08): a baby bed is an independent physical resource needed whenever there are
  // babies, and the engine prices it, so it is settled before the quote.
  const effectiveBabyBeds = babyBeds;
  req.body.babyBeds = effectiveBabyBeds;

  // Forward the offered flag of every property default into `offeredOptionIds` (rule 11 in §3.3).
  const propertyDefaultsOffered = propertyId && !composedStay
    ? propertyOptionDefaultsModel.listForProperty(Number(propertyId)).filter((d) => d.offered).map((d) => Number(d.optionId))
    : [];
  const offeredOptionIds = Array.from(new Set([
    ...((req.body.offeredOptionIds || []).map((id) => Number(id))),
    ...propertyDefaultsOffered,
  ]));

  // Per-reservation opt-out of the deposit/balance split — when 1, the engine collapses the
  // deposit to 0 and lets the balance absorb the whole pre-arrival total. See
  // specs/payments/disable-deposit-per-reservation.md.
  const depositDisabledFlag = req.body.depositDisabled ? 1 : 0;

  const engineInput = {
    db,
    propertyId: Number(propertyId),
    startDate, endDate, checkInTime, checkOutTime,
    adults, children, teens, babies,
    // specs/options/baby-bed-supplement.md — no `bookingId`: the reservation does not exist yet, so it can
    // never be grandfathered and every cot is billed.
    babyBeds: effectiveBabyBeds,
    discountPercent: req.body.discountPercent,
    discountTarget: req.body.discountTarget,
    discountFixedAmount: fixedDiscountEuros(req.body.discountAmountCents),
    stayDiscount: stayDiscountOf(req.body),
    customPrice: req.body.customPrice,
    selectedOptions: reservationOptions,
    customOptions: reservationCustomOptions,
    selectedResources: reservationResources,
    stayComposition: req.body.stayComposition,
    extraGuestSurchargeOffered: req.body.extraGuestSurchargeOffered,
    depositAmount: req.body.depositAmount,
    depositAmountOverride: req.body.depositAmountOverride,
    // specs/sas/adjustable-complement-amounts.md §3.2 rule 13 — applied last by the engine, over every
    // other branch, so it corrects even a frozen complement.
    complementAmountOverride: req.body.complementAmountOverride,
    balanceAmount: req.body.balanceAmount,
    offeredOptionIds,
    depositDisabled: depositDisabledFlag,
    // `platform` MUST reach the engine on CREATE too — without it a platform reservation is priced as
    // « direct » at creation (no single-transfer balance, no commission, no brut pin, no tax routing),
    // diverging from the live preview until the first edit.
    platform: req.body.platform,
    touristTaxInComplement: req.body.touristTaxInComplement,
    autoOptionsInComplement: req.body.autoOptionsInComplement,
    // specs/platforms/platform-payment-entry.md + platform-commission-line.md — these MUST reach the engine on SAVE
    // (not just the live preview), else the persisted finalPrice ignores the brut pin and the solde isn't
    // reduced to the net. Without this the fiche (live) and the books diverged (Yann P.: stored 983/892
    // vs fiche 994/903).
    platformCommissionAmount: req.body.platformCommissionAmount,
    // specs/platforms/platform-per-echeance-commission.md rule 3 — the engine clamps both commissions to their
    // échéance; the acompte one must reach it on SAVE too, or its clamp reads « none entered ».
    acompteCommissionAmount: req.body.acompteCommissionAmount,
    platformGrossAmount: req.body.platformGrossAmount,
    // specs/platforms/platform-extra-guest-complement.md §3.2 rule 4 — a brut entered at creation captures the
    // composition sold by the platform.
    platformPaidGuests: resolvePlatformPaidGuests(null, req.body),
    platformPaidAdults: resolvePlatformPaidAdults(null, req.body),
    // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 6 — the tourist tax the platform kept,
    // which comes back out of the brut. Forwarded on the SAVE paths too, not just the preview: the
    // fiche and the books have to price identically (the divergence platform-payment-entry had to fix).
    platformTouristTaxAmount: req.body.platformTouristTaxAmount,
    // specs/platforms/platform-deposit-toggle.md — whether this platform takes an acompte (global per platform).
    platformTakesDeposit: resolvePlatformTakesDeposit(req.body.platform),
    // specs/platforms/platform-payout-due-date.md — the platform's payout delay, which sets the solde deadline
    // at `endDate + N` instead of the guest-facing J-30.
    platformPayoutDueDays: resolvePlatformPayoutDueDays(req.body.platform),
    // specs/payments/payment-schedule-and-cancellation.md §3.1 — booked today: the acompte is due
    // `depositDueDays` from now, the solde 30 days before arrival at the earliest.
    ...scheduleQuoteInputs(db, 0),
  };
  const statementOptions = settleStatementOptions(engineInput, req.body.platformOptionsAmount);
  if (statementOptions.refusal) return res.status(400).json({ error: statementOptions.refusal.message, field: statementOptions.refusal.field, code: 'PLATFORM_OPTIONS_UNSETTLED' });
  if (!gateInsurance(res, engineInput, 0)) return;
  if (!refuseMisplacedSession(res, engineInput.selectedResources)) return;
  if (!refuseSessionConflict(res, engineInput.selectedResources)) return;
  let quote = calculateReservationQuote(engineInput);
  // The insurance price a plugin sets (specs/plugins/plugins-phase-3b-neat.md rule 2): cache only — the
  // preview warmed it, so the save bills what the preview announced.
  quote = quotePostProcessors.applySync({ engineInput, quote, calculate: calculateReservationQuote });
  if (quote.error) return res.status(quote.status || 400).json({ error: quote.error });
  // specs/devis/devis-discount-line.md rule 5 — a refused stay discount is never saved.
  const stayDiscountRefused = stayDiscountRefusal(quote);
  if (stayDiscountRefused) return res.status(400).json(stayDiscountRefused);
  // specs/reservations/platform-stays-always-saveable.md rules 2, 3 — a platform stay is recorded whatever its stay rules say.
  const judgement = judgeStayRules({ quote, platform: req.body.platform, movement: stayMovement(null, req.body) });
  if (judgement.blocks.minNights && !forceMinNights) {
    return res.status(409).json({
      error: `Cette réservation comporte ${quote.nights} nuit(s), inférieur au minimum requis (${quote.requiredMinNights}).`,
      code: 'MIN_NIGHTS', requiredMinNights: quote.requiredMinNights, nights: quote.nights, minNightsRules: quote.minNightsRules,
    });
  }
  if (judgement.blocks.maxNights && !forceMaxNights) {
    return res.status(409).json(maxNightsErrorPayload(quote));
  }
  if (judgement.blocks.changeover && !forceChangeover) {
    return res.status(409).json(changeoverErrorPayload(quote));
  }
  if (!forceTypedCounts) {
    const typedAlerts = alertsForQuote(quote, req.body, rawReservationOptions, null);
    if (typedAlerts.length > 0) return res.status(409).json(typedCountsErrorPayload(typedAlerts));
  }
  // Loop r1 prod-data-3 — a stay created with an acompte typed on a property that has none meets the refusal the save gives (nothing stored yet).
  const createOffRefusal = Number(req.body.depositAmountOverride) > 0 ? acompteOffRefusal(engineInput.propertyId) : null;
  if (createOffRefusal) return res.status(400).json({ error: createOffRefusal, code: 'LEDGER_AMOUNT_REFUSED' });

  // specs/linen/bed-config-in-linen-card.md §3 rules 7 and 12 — single/double bed counts are only meaningful
  // when the saved reservation carries at least one `countsAsBedLinen = 1` option, so they are zeroed
  // otherwise. Read on the lines the engine kept (what is persisted), not on the payload: an option
  // not offered on this property is dropped by the engine, and the beds must go with it. Coerced
  // BEFORE `checkCapacity` so values that won't be persisted cannot trip the capacity error.
  // Mutating `req.body` is intentional: the model reads from it.
  const bedLinenIncluded = hasBedLinenOption(quote.optionLines);
  const effectiveSingleBeds = bedLinenIncluded ? singleBeds : 0;
  const effectiveDoubleBeds = bedLinenIncluded ? doubleBeds : 0;
  req.body.singleBeds = effectiveSingleBeds;
  req.body.doubleBeds = effectiveDoubleBeds;

  const nightBlocks = getNightBlocksFromTimes(checkInTime, checkOutTime);
  // The model rejects `startDate < today` by default. An admin who unlocked the fiche lifts that
  // single guard, so backfilling a past reservation is possible (rule 17a). Overlap / capacity /
  // closures still apply.
  const validationError = model.validateAvailability(
    propertyId, startDate, endDate, checkInTime, checkOutTime, null, nightBlocks,
    { allowPastDates: pastUnlockRequested(req) },
  );
  if (validationError) return res.status(409).json(validationError);

  // A stay a plugin composes places its guests property by property (the plugin judged it above): the lead property's capacity is not its own. The cot
  // STOCK is the establishment's (domain-privatization rule 30), so it is judged below like any stay's.
  const capacityError = composedStay ? null : checkCapacity({
    propertyId, adults, children, teens, babies,
    singleBeds: effectiveSingleBeds, doubleBeds: effectiveDoubleBeds,
    forceCapacity: forceCapacity || !judgement.capacityJudged,
    forceBeds: Boolean(forceCapacity),
  });
  if (capacityError) return res.status(400).json({ error: capacityError });

  const babyError = checkBabyBeds({ propertyId, startDate, endDate, children, babies, babyBeds: effectiveBabyBeds, excludeId: null, stockPropertyIds: composedStay ? req.body.stockPropertyIds : null });
  if (babyError) return res.status(400).json({ error: babyError });

  // specs/reservations/reservation-number-and-search.md rule 13 — the row, its number and its lines are written as
  // one: a failure anywhere (a number collision, a resource no longer free) leaves no numberless stay
  // behind to block the dates and leak into the iCal export.
  const creation = db.transaction(() => {
    const id = model.insertReservation(req.body, quote, nightBlocks);
    model.storePlatformOptionsAmount(id, req.body.platformOptionsAmount);
    model.addHistoryEntry(id, 'create', [
      { field: 'sourceType', label: 'Origine', from: null, to: 'Création manuelle' },
    ]);
    // The engine's own lines (a baby cot, an early/late check-in) are written even when the payload
    // ticked no option: they are in the price, and a cot billed without its row was read as
    // « grandfathered » by the next save, which dropped it (baby-bed-supplement rule 19).
    model.insertOptions(id, quote.optionLines);
    if (reservationCustomOptions && reservationCustomOptions.length > 0) model.insertCustomOptions(id, quote.optionLines);
    model.insertNights(id, quote.nightlyBreakdown);
    staySeams.persist(id, req.body, quote, db);

    if (reservationResources && reservationResources.length > 0) {
      const resourceError = insertResourceLines(id, quote, { propertyId, startDate, endDate, excludeId: null });
      if (resourceError) throw new CreationRefused(resourceError);
    }

    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 3 — a reservation created while the
    // stay is already running (walk-in, saisie a posteriori, import iCal) takes its own extras as the
    // baseline: nothing it was created with counts as sold mid-stay.
    model.captureArrivalExtrasBaselineIfDue(id);

    // specs/sas/adjustable-complement-amounts.md §3.6 rule 36 — the fiche decides how an adjusted complement
    // splits across the accounting postes, and stores it. Runs after the lines: it reads them.
    model.syncComplementAllocation(id, { autoAmount: quote.complementAmountAuto });
    return id;
  });
  let reservationId;
  try {
    reservationId = creation();
  } catch (err) {
    if (err instanceof CreationRefused) return res.status(err.refusal.status).json(err.refusal.body);
    throw err;
  }
  // specs/payments/payment-link-lifecycle.md rule 32 — a stay that holds its nights takes them from unpaid requests.
  withdrawForStay(db, reservationId);

  res.json({ id: reservationId, reservationNumber: model.getReservationNumber(reservationId) });
  // Plugins react after the response and can never fail it (specs/plugins/plugins-phase-1-sdk.md rule 9).
  emitPluginEvent('reservation.created', { reservationId });
  // No acompte request leaves here (specs/payments/payment-schedule-and-cancellation.md §1 amendment, rule 36):
  // the booking raises a `deposit_to_request` row on the dashboard instead, and the operator sends it.
}

// The HTTP creation of a stay. A client typed on the fiche (`newClient`) is written in the same
// transaction (specs/clients/clients.md rule 13).
function create(req, res) {
  if (!req.body || req.body.clientId || !req.body.newClient) {
    try {
      return createStay(req, res);
    } catch (err) {
      if (unknownClient(err, req.body && req.body.clientId)) return res.status(400).json(CLIENT_REQUIRED);
      throw err;
    }
  }
  const result = saveWithDraftClient({
    db,
    clientsModel: require('../../clients/models/clientsModel'),
    body: req.body,
    source: require('../../clients/utils/clientAudit').sourceOfRequest(req),
    run: (body) => {
      const recorder = createResultRecorder();
      createStay({ ...req, body }, recorder);
      return recorder.result();
    },
  });
  return res.status(result.status).json(result.body);
}

const { isGeneralDepositOff } = require('../../payments/utils/directPaymentPolicy');
const formatEurosFr = (n) => require('../utils/reservationLedger').formatEuros(n);

// Loop r1 prod-data-3 — with the property's acompte switched off the engine ignores a typed acompte (schedule.js, rule 5).
function acompteOffRefusal(propertyId) {
  const property = db.prepare('SELECT depositEnabled FROM properties WHERE id = ?').get(Number(propertyId));
  if (property && property.depositEnabled != null && Number(property.depositEnabled) !== 1) {
    return 'Le logement n’a pas d’acompte : aucun acompte ne peut être saisi.';
  }
  return isGeneralDepositOff(db) ? 'L’établissement ne demande pas d’acompte : aucun acompte ne peut être saisi.' : null;
}

// specs/payments/reservation-payment-ledger.md rules 16, 18, 21 — the save-side twin of the row editor.
function ledgerAmountRefusal({ body, stored, quote, engineInput }) {
  const blank = (v) => v === '' || v === null || v === undefined;
  const H = round2(quote.accommodationPreArrival);
  const storedOverride = blank(stored.depositAmountOverride) ? null : round2(stored.depositAmountOverride);
  const nextOverride = blank(body.depositAmountOverride) ? null : round2(body.depositAmountOverride);
  const depositPaid = Number(stored.depositPaid || 0) === 1;
  // Loop r1 prod-data-3 — with the property's acompte switched off the engine ignores a typed acompte (schedule.js, rule 5): refuse it
  // instead of storing an amount nobody can see or explain. A stored value sent back unchanged is not re-judged.
  // A 0 € acompte ticked as collected (older code) holds nothing the typed amount could change: it is judged like an open acompte.
  if (nextOverride != null && nextOverride > 0 && nextOverride !== storedOverride && (!depositPaid || !(round2(stored.depositAmount) > 0))) {
    const off = acompteOffRefusal(engineInput && engineInput.propertyId);
    if (off) return off;
  }
  if (nextOverride != null && nextOverride !== storedOverride && !depositPaid && nextOverride > H + 0.004) {
    return `L'acompte ne dépasse pas l'hébergement (${formatEurosFr(H)}) : la taxe de séjour reste sur le solde.`;
  }
  // Rule 18 floor — a solde typed in the ledger never takes the accommodation under the acompte received.
  if (body.ledgerAmountEdit === 'balance' && depositPaid && quote.accommodationPreArrival < round2(stored.depositAmount) - 0.004) {
    const { floorPrice } = require('../../finance/utils/ledgerAmountEdit');
    const evaluate = (customPrice) => calculateReservationQuote({ ...engineInput, customPrice });
    const floorQuote = evaluate(floorPrice({ evaluate, startPrice: quote.accommodationAdjustedPrice, acompte: round2(stored.depositAmount) }));
    return `Pas en dessous de ${formatEurosFr(floorQuote.balanceAmount)} : l'acompte perçu (${formatEurosFr(stored.depositAmount)}) couvre déjà l'hébergement.`;
  }
  return null;
}

// Rule 23 — « Acompte : 252,00 € → 300,00 € », « Solde : 614,40 € → 600,00 € (acompte 266,40 €) ».
function ledgerHistoryChange({ body, stored, quote }) {
  const edited = body.ledgerAmountEdit;
  if (edited === 'deposit' && round2(stored.depositAmount) !== round2(quote.depositAmount)) {
    return { field: 'ledgerDepositAmount', label: 'Acompte', from: formatEurosFr(stored.depositAmount), to: formatEurosFr(quote.depositAmount) };
  }
  if (edited === 'balance' && round2(stored.balanceAmount) !== round2(quote.balanceAmount)) {
    return {
      field: 'ledgerBalanceAmount', label: 'Solde',
      from: formatEurosFr(stored.balanceAmount),
      to: `${formatEurosFr(quote.balanceAmount)} (acompte ${formatEurosFr(quote.depositAmount)})`,
    };
  }
  return null;
}

// The HTTP save of the fiche. The work itself lives in `performUpdate` so a server caller (a plugin,
// through `ctx.core.reservations.update`) goes through exactly the same validation, pricing, history and
// `reservation.updated` event as the operator's « Enregistrer » (specs/platforms/gites-de-france-mail-intake.md §4.1).
//
// specs/payments/reservation-payment-ledger.md rules 29-30 (§9 Q3) — when the stay carries an open payment link,
// the save is first played in a rolled-back transaction to learn the amounts it would store. A link
// whose amount would change and that the guest has paid meanwhile refuses the save (409
// LINK_ALREADY_PAID); otherwise the save goes through and the stale links are retired and deactivated.
// The fiche rewrites every column from its form: a save built on a version older than the stored one
// would silently revert what a plugin, the iCal sync or another tab wrote meanwhile. The client sends the
// `updatedAt` it loaded; a caller that omits it (a script) is not checked.
function staleFicheRefusal(reservationId, body) {
  const loaded = body && body.loadedUpdatedAt;
  if (loaded == null || loaded === '') return null;
  const row = model.getRow(reservationId);
  if (!row || String(row.updatedAt || '') === String(loaded)) return null;
  return { status: 409, body: { error: 'Fiche modifiée entre-temps.', code: 'STALE_FICHE' } };
}

async function update(req, res) {
  try {
    const id = Number(req.params.id);
    // specs/tech/reservations-backend-mvc.md rule 20 — before anything reads the request. The internal writers
    // (`performUpdate`) build their own bodies and do not pass here.
    const stored = model.getRow(id);
    // Rule 26 reading (audit R44-C-L3) — a stay that does not exist is refused first, whatever the body says.
    if (!stored) return res.status(404).json({ error: 'Réservation non trouvée' });
    const shapeRefusal = stayShapeRefusal(req.body || {}, stored);
    if (shapeRefusal) return res.status(400).json(shapeRefusal);
    const stale409 = staleFicheRefusal(id, req.body);
    if (stale409) return res.status(stale409.status).json(stale409.body);
    const unlockPast = pastUnlockRequested(req);
    const open = openPaymentLinks(id);
    let stale = [];
    if (open.length > 0) {
      const preview = performUpdate(id, req.body, { unlockPast, dryRun: true });
      if (preview.status !== 200) return res.status(preview.status).json(preview.body);
      stale = ledgerLinks.staleLinks(open, preview.row);
      const paidLink = await ledgerLinks.findPaidStaleLink(stale, paymentProviders.active());
      if (paidLink) {
        return res.status(409).json({
          error: `Le lien de ${formatEurosFr(Number(paidLink.amountCents) / 100)} vient d'être payé : montant non modifié.`,
          code: 'LINK_ALREADY_PAID',
        });
      }
    }
    const staleAfterAwait = staleFicheRefusal(id, req.body);
    if (staleAfterAwait) return res.status(staleAfterAwait.status).json(staleAfterAwait.body);
    const linesBefore = require('../../catalogue/models/extraSalesModel').lineIds(id);
    const rowBefore = model.getRow(id);
    const result = performUpdate(id, req.body, { unlockPast });
    // Loop t1 D-2 — a line the operator added on the fiche is stamped as it is written (its sale date is today, never the booking's at the next boot);
    // loop t2 D2-1 — a line the stay already held keeps the booking's date.
    // Loop t3 T3-4 — …and where the save put its money (`rowBefore`: the buckets it started from).
    if (result.status === 200) require('../../pricing/models/pricingLinesMigration').stampFicheLines(db, id, new Date().toISOString(), linesBefore, { rowBefore });
    if (result.status === 200 && stale.length > 0) await retireStaleLinks(id);
    return res.status(result.status).json(result.body);
  } catch (err) {
    // eslint-disable-next-line no-console
    if (isWrongFieldType(err)) return res.status(WRONG_FIELD_TYPE.status).json(WRONG_FIELD_TYPE.body);
    if (unknownClient(err, req.body && req.body.clientId)) return res.status(400).json(CLIENT_REQUIRED);
    console.error('[reservations] update failed:', err);
    return res.status(500).json({ error: 'Enregistrement impossible.' });
  }
}

function linkOwnerIds(reservationId) {
  return require('../../clients/utils/deletionGuard').withConvertedDevis(db, [Number(reservationId)]);
}

function openPaymentLinks(reservationId) {
  try {
    const paymentLinksModel = require('../../payments/models/paymentLinksModel');
    // The links of the devis converted into the stay keep the devis id.
    return linkOwnerIds(reservationId).flatMap((ownerId) => paymentLinksModel.listForReservation(ownerId))
      .filter((l) => l.status === 'open');
  } catch {
    return [];
  }
}

// Rule 29 — retire every open link whose amount no longer matches the stored row, then deactivate it
// at the provider; a provider that cannot answer leaves the remote-deactivation marker for the poll.
async function retireStaleLinks(reservationId) {
  const paymentLinksModel = require('../../payments/models/paymentLinksModel');
  const row = model.getRow(Number(reservationId));
  if (!row) return;
  const retired = [];
  for (const link of ledgerLinks.staleLinks(openPaymentLinks(reservationId), row)) {
    retired.push(...paymentLinksModel.retireForAmountChange(link.reservationId, link.type, ledgerLinks.linkAmountCents(link.type, row)));
  }
  if (retired.length === 0) return;
  try {
    await require('../../payments/utils/paymentLinkDeactivation').deactivateAbandonedLinks(retired, { paymentLinksModel });
  } catch { /* the marker stays: the poll retries */ }
}

// Rule 122 (loop t9 S9-2) — what the engine's open arrival complement (before its note credit) holds above the stored one, in cents: `engine` is
// the base row of a sale or the run's own quote. The engine's credit on the complement is held by the stored stay except the part owed back
// beyond what the engine itself leaves unabsorbed (the notes' part and the stay's own credit of rule 121 alike); a stored complement equal to the engine's once that held credit is taken off is the
// engine's (a stay it reproduces): nothing above. Otherwise the stored complement holds none of the credit — it sits in the remainder, the
// solde, or is owed — and the whole gap is unstored. 0 on a collected or adjusted complement, whose credit the engine never takes.
function complementCreditPhantomCents(stored, engine, owedCents) {
  if (!stored || !engine || Number(stored.complementPaid || 0) === 1 || stored.complementAmountOverride != null) return 0;
  const cuts = engine.noteCreditCuts || {};
  const cut = toCents(cuts.complementAmount);
  const pre = toCents(engine.complementAmountAuto ?? engine.complementAmount) + cut;
  const held = Math.max(0, cut - Math.max(0, (Number(owedCents) || 0) - toCents(cuts.unabsorbed) - toCents(cuts.stayUnabsorbed)));
  const kept = toCents(stored.complementAmount);
  return kept === pre - held ? 0 : Math.max(0, pre - kept);
}

// `body` is the full PUT payload of the fiche (the model rewrites every column from it). `unlockPast`
// is the admin's « Déverrouiller cette fiche » for this one save. `dryRun` plays the save inside a
// transaction that is rolled back and returns the row it would have stored (`row`), without the
// `reservation.updated` event. Returns `{ status, body }`.
const DRY_RUN = Symbol('dry-run');
// `sale` (specs/pricing/pricing-components.md §3 rules 8, 9, 54): the caller sells, offers, removes or discounts a line of the stored stay (`extraSale`),
// named by its seller (`fiche`, `sas`, `shop`: that seller's sale pipeline); the nights are read as stored and the stay's shape (minimum /
// maximum nights, changeover) is not judged. Never a body field: a client cannot ask for it.
// `saleBase` (rule 30, owner 2026-11-15): the row the same engine gives the stored stay before the sale (a `restatePricing` dry run). The save then
// writes the stored stay plus what the sale moved — `stored + (after − saleBase)` on the money a line moves, the stored figure on every other one —
// and leaves the nights, the stay lines, the tax and extra-guest records as they are: a sale never carries the engine's drift into the stay.
// `now` (rule 102): the gesture's moment — every clock reading of the save (lock, window, baseline) is that one, never the wall clock.
// `atArrival` (guest-app rule 110 a): a gesture on the arrival complement of an arrival not validated yet — see `enterMidStayExtrasWindow`.
// `arrivalTimeChange` (specs/guest-app/guest-app-arrival-time.md rules 8, 14): the guest's change of arrival hour (`utils/arrivalTimeChange.js`) — the one gesture
// that keeps the `early_check_in` line it sells and, on a stay whose hour has passed unvalidated, may still move `checkInTime` (later only: the module judges it).
function performUpdate(reservationId, body, {
  unlockPast = false, dryRun = false, sale = null, saleBase = null, unpaidLine = false, now = null, atArrival = false, equipmentBefore = null, arrivalTimeChange = false,
} = {}) {
  return stayClockModel.withNow(now, () => performUpdateNow(reservationId, body, {
    unlockPast, dryRun, sale, saleBase, unpaidLine, atArrival, equipmentBefore, arrivalTimeChange,
  }));
}

function performUpdateNow(reservationId, body, {
  unlockPast, dryRun, sale, saleBase, unpaidLine, atArrival, equipmentBefore, arrivalTimeChange,
}) {
  const res = createResultRecorder();
  if (!dryRun) {
    applyUpdate({ body, params: { id: reservationId } }, res, Boolean(unlockPast), {
      sale: sale || null, saleBase, unpaidLine, atArrival, equipmentBefore, arrivalTimeChange,
    });
    const result = res.result();
    // specs/payments/payment-link-lifecycle.md rule 32 — every save path (fiche, SAS, plugins, platform intakes): a stay
    // that holds its nights after the save takes them from the unpaid requests it now covers. Never on a dry run.
    if (result.status === 200) withdrawForStay(db, Number(reservationId));
    // specs/payments/direct-installments.md rule 17 — whoever saved (the fiche, a plugin, the SAS), the links that bill
    // an amount the save just changed are abandoned and deactivated; the poll retries should the provider fail.
    if (result.status === 200) installments.retireChangedLinks(reservationId);
    return result;
  }
  let preview = null;
  try {
    db.transaction(() => {
      applyUpdate({ body: structuredClone(body), params: { id: reservationId } }, res, Boolean(unlockPast), {
        silent: true, sale: sale || null, saleBase, atArrival, equipmentBefore, arrivalTimeChange,
      });
      preview = {
        ...res.result(),
        row: {
          ...model.getRow(Number(reservationId)),
          ...(res.enginePreArrivalAmount != null ? { preArrivalAmount: res.enginePreArrivalAmount } : {}),
          ...(res.engineNoteCreditCuts ? { noteCreditCuts: res.engineNoteCreditCuts } : {}),
        },
      };
      throw DRY_RUN;
    })();
  } catch (err) {
    if (err !== DRY_RUN) throw err;
  }
  return preview;
}

function withLineDiscounts(facts, discounts) {
  if (!discounts || typeof discounts !== 'object') return facts;
  const out = { ...facts };
  for (const [key, cents] of Object.entries(discounts)) out[key] = { ...(out[key] || {}), discountCents: Math.max(0, Math.round(Number(cents) || 0)) };
  return out;
}

const ARRIVAL_LINE_RENAME_MESSAGE = 'Une prestation ne peut plus être renommée une fois le séjour commencé.';
const ARRIVAL_EXTRAS_FROZEN_MESSAGE = 'Une prestation vendue à l\'arrivée ne peut être ni retirée ni réduite.';
const MID_STAY_EXTRAS_CLOSED_MESSAGE = 'Complément de fin de séjour déjà encaissé : décocher « payé » d’abord.';

// The payment flags a stored stay is priced on: the stored ones, never the request's (reservation-payment-ledger rule 13). Shared by the save
// and its preview (loop t14 S14-3): a fiche posting stale flags saw a new line in the paid solde that the save put in the arrival complement.
function storedPaymentFlagsOf(stored, depositDisabledFlag) {
  return {
    depositPaid: depositDisabledFlag ? false : Number(stored.depositPaid || 0) === 1,
    balancePaid: Number(stored.balancePaid || 0) === 1,
    complementPaid: Number(stored.complementPaid || 0) === 1,
  };
}

// specs/sas/mid-stay-extras-on-locked-fiche.md rule 8 — inside the window the routing of every line is
// the stored one (a mid-stay sale goes to the end-of-stay complement whatever it is), so the payload
// cannot move it; a line with no stored counterpart falls back to the engine's default.
function pinStoredRouting(body, routing, newLineInComplement = false) {
  const pin = (line, stored) => {
    const { inComplement, ...rest } = line;
    if (stored !== undefined) return { ...rest, inComplement: stored };
    return newLineInComplement ? { ...rest, inComplement: 1 } : rest;
  };
  // Rule 85 (loop t9 B9-5) — each body line takes its OWN stored routing (by `lineId`); two lines of one article never share one pin.
  const storedOf = (line, byLine, byArticle, articleId) => {
    if (line.newLine) return undefined;
    if (line.lineId != null && byLine && byLine.has(Number(line.lineId))) return byLine.get(Number(line.lineId));
    return byArticle.get(Number(articleId));
  };
  if (Array.isArray(body.options)) {
    body.options = body.options.map((o) => pin(o, storedOf(o, routing.optionLines, routing.options, o.optionId)));
  }
  if (Array.isArray(body.resources)) {
    body.resources = body.resources.map((r) => pin(r, storedOf(r, routing.resourceLines, routing.resources, r.resourceId)));
  }
  if (Array.isArray(body.customOptions)) {
    const matches = matchStoredCustomLines(body.customOptions, routing.customs);
    body.customOptions = body.customOptions.map((c, index) => pin(c, matches[index] ? matches[index].inComplement : undefined));
  }
  if (Array.isArray(body.autoOptionsInComplement)) {
    body.autoOptionsInComplement = body.autoOptionsInComplement
      .filter((optionId) => routing.options.get(Number(optionId)) === 1);
  }
}

// specs/reservations/reservation-save-keeps-pricing.md rule 19 — the contribs are the money each line collected, written by the
// payment flip only: a priced save carries the stored ones onto the posted lines, whatever the request says. The
// engine keeps them, and drops them on a line forced to the complement, like a catalogue option's.
function carryStoredCustomContribs(id, body) {
  if (!Array.isArray(body.customOptions) || body.customOptions.length === 0) return;
  const matches = matchStoredCustomLines(body.customOptions, model.getStoredRouting(id).customs);
  body.customOptions = body.customOptions.map((line, index) => ({
    ...line,
    acompteContribTtc: matches[index] ? matches[index].acompteContribTtc : null,
    soldeContribTtc: matches[index] ? matches[index].soldeContribTtc : null,
  }));
}

// specs/sas/mid-stay-extras-on-locked-fiche.md §3.3 — opens the window for this save when the fiche is
// locked and its end-of-stay complement is not collected. Pins everything rule 8 keeps locked
// (routing, tariff refresh, the bed counts of a linen sold at arrival) and returns the state the
// arrival floors are checked against; null when the window is closed or the fiche is unlocked.
// The window's routing (rule 102): open or not, and where a new line goes. Shared by the save and its preview (loop t14 S14-3).
function midStayWindowRouting(id, today, nowTime, { atArrival = false } = {}) {
  // Rule 102 — one moment: the window, the lock and the routing of a new line read the stay clock at the gesture's `now`.
  const started = stayStartedNow(id);
  const row = model.getRow(id);
  if (!midStayExtrasWindow(row, today, nowTime, started).extrasEditable) return null;
  // Guest-app rule 110 a, pricing-components rule 102 — the check-in hour has passed but the arrival is not validated and its complement is not
  // collected (the guest is late): the arrival complement is still open. Its unpaid arrival lines are not frozen (an order is changed at the
  // door), and an `atArrival` gesture routes its new line to that complement and never reads it as a sale of the stay.
  const arrivalOpen = started && !isArrivalValidated(row)
    && Number(row.complementPaid || 0) !== 1 && Number(row.complementPaidCash || 0) !== 1;
  return { row, started, arrivalOpen, toArrival: !started || (atArrival && arrivalOpen) };
}

function enterMidStayExtrasWindow(id, body, today, nowTime, { atArrival = false } = {}) {
  const window = midStayWindowRouting(id, today, nowTime, { atArrival });
  if (!window) return null;
  const { row, toArrival } = window;
  // The fiche is locked, so the stay has started whether or not the check-in was marked: pin what it
  // carries now as « sold at arrival » (rule 10), unconditionally.
  pinStoredRouting(body, model.getStoredRouting(id), toArrival);
  body.refreshPricingToCurrent = false;
  const baselines = midStayWindowBaselines(id, window, body);
  // Rule 8 — the bed counts follow the linen line: they move only when the payload brings a bed-linen
  // option that was not sold at arrival; in every other case they stay what is stored.
  const floors = arrivalLineFloors(baselines.peeked, baselines.beforeLines);
  const newLinen = (Array.isArray(body.options) ? body.options : [])
    .filter((option) => !floors[extraLineKey(option)]);
  if (!hasBedLinenOption(newLinen)) {
    body.singleBeds = row.singleBeds;
    body.doubleBeds = row.doubleBeds;
  }
  return {
    baseline: baselines.frozenBaseline, beforeLines: baselines.beforeLines, started: window.started,
    engineBaseline: baselines.engineBaseline, openKeys: baselines.openKeys, rebaseKeys: baselines.arrivalKeys,
  };
}

// The baselines an open window prices on (rule 102): the arrival floors, and the engine's, where a key of the open arrival complement (a late
// guest's unpaid arrival lines, an `atArrival` gesture's new lines) never reads above the baseline. Read, not written: the baseline is stored by
// the write itself, after every refusal of the save. Shared by the save and its preview (loop t15 S15-2), so both price on one baseline.
// `lines`: the gesture's lines (`options` / `resources` / `customOptions`), already pinned.
function midStayWindowBaselines(id, window, lines) {
  const { row, started, arrivalOpen, toArrival } = window;
  const peeked = model.peekArrivalExtrasBaseline(id);
  const beforeLines = model.readExtraLinesWithQuantity(id);
  const openKeys = arrivalOpen ? openArrivalKeys(beforeLines, row.midStaySettledNotes) : [];
  const newKeys = started && toArrival ? appendedLineKeys(lines) : [];
  const parsed = parseBaseline(peeked) || {};
  const frozenBaseline = openKeys.length ? JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([key]) => !openKeys.includes(key)))) : peeked;
  // Rule 102 d (loop t3, T3-2) — a key of the open arrival complement is the arrival's whatever the gesture does to it (offered, billed again,
  // discounted): the engine never reads it above the baseline, and the rebase after the write holds what its arrival lines then hold.
  const arrivalKeys = [...new Set([...openKeys, ...newKeys])];
  const engineBaseline = started
    ? (arrivalKeys.length ? JSON.stringify({ ...parsed, ...Object.fromEntries(arrivalKeys.map((key) => [key, ARRIVAL_LINE_NEVER_MID_STAY])) }) : peeked)
    : (model.getArrivalExtrasBaseline(id) || null);
  return {
    peeked, beforeLines, openKeys, arrivalKeys, frozenBaseline, engineBaseline,
  };
}

// An amount no arrival line reaches: a key the gesture sends to the open arrival complement is never read above the baseline (rule 102).
const ARRIVAL_LINE_NEVER_MID_STAY = 1e9;

// The keys whose every stored line is collected at the arrival and paid by no card before it: the open arrival complement's own (rule 102). An
// offered line counts (loop t3, T3-2): offered at the door by mistake, it is billed again or removed there, until the arrival is validated.
function openArrivalKeys(beforeLines, notesRaw) {
  const prepaid = new Set(Object.keys(settledByKey(parseMidStayNotes(notesRaw).filter((note) => note && note.beforeArrival))));
  const byKey = new Map();
  for (const line of beforeLines || []) {
    const key = extraLineKey(line);
    if (!key) continue;
    byKey.set(key, (byKey.get(key) !== false) && line.collectAt === 'arrival');
  }
  return [...byKey].filter(([key, open]) => open && !prepaid.has(key)).map(([key]) => key);
}

// The keys of the lines a gesture appends (`newLine`), as the writer will key them.
function appendedLineKeys(body) {
  return [...(body.options || []), ...(body.resources || []), ...(body.customOptions || []).map((line) => ({ ...line, isCustom: true }))]
    .filter((line) => line && line.newLine)
    .map((line) => extraLineKey(line))
    .filter(Boolean);
}

// Rule 85 — a line the caller appends (`newLine`) is numbered before the engine prices it, so its key is the one it keeps once written.
// Every posted line then names its key: the article's first line keeps `opt:<id>` / `res:<id>`, a later one is `line:<table>:<lineId>`, so the
// arrival floors and the routing of a save judge each line on its own (rule 85).
function numberAppendedLines(body) {
  for (const [list, table] of [['options', 'reservation_options'], ['resources', 'reservation_resources']]) {
    if (!Array.isArray(body[list])) continue;
    const numbered = body[list].map((line) => (line && line.newLine && line.lineId == null ? { ...line, lineId: nextLineId(db, table) } : line));
    body[list] = keyLines(table, numbered.map((line) => ({ ...line }))).map(({ key }, index) => (
      key.startsWith('line:') && !numbered[index].isCustom ? { ...numbered[index], lineKey: key } : numbered[index]
    ));
  }
}

// Rule 94 (loop t2 N-4) — a custom line the save appends (no stored line answers it) under a label another custom line of the stay holds is
// numbered (« Bière locale (2) »), as a sale's and the arrival SAS's are: its payment, its discount and its removal stay its own. A stored line
// keeps its label, so a stay that already holds two lines of one label (stored before this rule) keeps them as they are.
// The preview (S14-1) and the creation (S14-2, `id` 0: nothing stored, every repeat is numbered) take the same numbering.
function numberRepeatedCustomLabels(id, body) {
  body.customOptions = numberedCustomLinesOf(id, body.customOptions);
}

function numberedCustomLinesOf(id, customOptions) {
  if (!Array.isArray(customOptions) || customOptions.length < 2) return customOptions;
  const matches = matchStoredCustomLines(customOptions, id > 0 ? model.getStoredRouting(id).customs : []);
  return numberRepeatedCustomLines(customOptions, (index) => Boolean(matches[index]));
}

// The priced lines as the writer takes them: a line the engine did not number (the article's FIRST, whose key stays the legacy one) still
// names the stored line the posted request named, so a save that drops the first of two lines does not hand the survivor the dropped one's
// row (rule 85). The engine's own output is never touched.
function withPostedLineIds(pricedLines, postedLines, articleField) {
  const named = new Set((pricedLines || []).filter((line) => line.lineId != null).map((line) => Number(line.lineId)));
  const free = new Map();
  for (const posted of postedLines || []) {
    if (posted.lineId == null || named.has(Number(posted.lineId))) continue;
    const article = Number(posted[articleField]);
    free.set(article, [...(free.get(article) || []), Number(posted.lineId)]);
  }
  return (pricedLines || []).map((line) => {
    const queue = line.lineId == null ? free.get(Number(line[articleField])) : null;
    return queue && queue.length ? { ...line, lineId: queue.shift() } : line;
  });
}

function applyUpdate(req, res, pastUnlocked, {
  silent = false, sale = null, saleBase = null, unpaidLine = false, atArrival = false, equipmentBefore = null, arrivalTimeChange = false,
} = {}) {
  const storedBefore = model.getRow(Number(req.params.id));
  // specs/tech/reservations-backend-mvc.md rule 26 reading (audit R44-C-L3) — a stay that does not exist is refused before any
  // pricing or write: the insert used to reach the lines and fail on their foreign key (500).
  if (!storedBefore) return res.status(404).json({ error: 'Réservation non trouvée' });
  const financeError = validateStayFinance(req.body, storedBefore);
  if (financeError) return res.status(400).json(financeErrorBody(financeError));

  // specs/tech/reservations-backend-mvc.md rule 15 — the numbers of the lines and the party, before anything reads
  // them; what the stay already stores is not re-judged.
  const inputRefusal = lineInputRefusal(req.body, bookingLinesModel.getStoredTypedCounts(Number(req.params.id)), storedBefore);
  if (inputRefusal) return res.status(400).json(inputRefusal);
  // Rules 3, 5-8 of domain-privatization — the plugin's judgement of the composition the body carries (a save with none leaves the stored one as it is).
  const judged = staySeams.judge(req.body, storedBefore);
  if (judged.refusal) return res.status(judged.refusal.status).json(compositionRefusalBody(judged.refusal));
  req.body = judged.body;
  const unavailable = storedBefore.kind === 'reservation' ? staySeams.availabilityRefusal(req.body, storedBefore) : null;
  if (unavailable) return res.status(unavailable.status).json(availabilityRefusalBody(unavailable));
  const composedStay = Boolean(req.body.stayComposition) || composesStay(db, Number(req.params.id));

  // specs/tech/reservations-backend-mvc.md rule 11 — sound dates before any pricing or availability check; rule 13 —
  // only an edited date is held to the horizon.
  const datesRefusal = stayDatesRefusal(req.body.startDate, req.body.endDate, { stored: model.getRow(Number(req.params.id)) });
  if (datesRefusal) return res.status(400).json(stayDatesRefusalBody(datesRefusal));
  const itemsRefusal = stayItemDatesRefusal({
    options: req.body.options, resources: req.body.resources, startDate: req.body.startDate, endDate: req.body.endDate,
    stored: bookingLinesModel.getStoredItemDates(Number(req.params.id)),
  });
  if (itemsRefusal) return res.status(400).json(stayDatesRefusalBody(itemsRefusal));

  // Data invariant: never persist an empty platform — see `normalisePlatform`.
  req.body.platform = normalisePlatform(req.body.platform);

  // specs/tech/reservations-backend-mvc.md rule 23 — a blank time is not sent: the stay keeps its own, as a devis does.
  if (storedBefore && (!req.body.checkInTime || !req.body.checkOutTime)) {
    const defaultTimes = model.getPropertyDefaultTimes(storedBefore.propertyId) || {};
    if (!req.body.checkInTime) req.body.checkInTime = storedBefore.checkInTime || defaultTimes.checkInTime;
    if (!req.body.checkOutTime) req.body.checkOutTime = storedBefore.checkOutTime || defaultTimes.checkOutTime;
  }

  const id = Number(req.params.id);
  req.body = splitPaidLineSessions(db, id, req.body);
  numberAppendedLines(req.body);
  numberRepeatedCustomLabels(id, req.body);

  const cancelled = readOnlyRefusal(db, id);
  if (cancelled) return res.status(cancelled.status).json(cancelled.body);

  // specs/tech/reservations-backend-mvc.md rule 20 — refused here rather than by the NOT NULL constraint (a 500), as on the creation.
  if (!req.body.clientId) return res.status(400).json(CLIENT_REQUIRED);

  // specs/payments/direct-installments.md rule 1 — a plan with money in keeps the reservation on the own channels.
  const planRefusal = installments.platformChangeRefusal(id, req.body.platform);
  if (planRefusal) return res.status(planRefusal.status).json(planRefusal.body);

  // specs/payments/reservation-payment-ledger.md rule 13 — the save never writes a payment state: the four
  // caution columns are re-read from the database like the paid flags (single-payment-from-the-fiche
  // rule 11bis). The payment PATCH, with its guards, is the only way to change them.
  // The caution AMOUNT too (specs/payments/caution-live-from-property.md rule 9): the fiche displays the live
  // property amount, so echoing it back rewrote the stored one — a phantom « Caution 0 € → 500 € » in
  // the history, and a 400 on every started stay once the property's default had moved.
  const storedCaution = model.getRow(id) || {};
  for (const col of ['cautionAmount', 'cautionReceived', 'cautionReceivedDate', 'cautionReturned', 'cautionReturnedDate']) {
    req.body[col] = storedCaution[col] ?? null;
  }

  // Reservation number override collision guard (specs/reservations/reservation-number-and-search.md §3 rule 4) —
  // a blank value keeps the existing number (handled in the model), so only a non-empty duplicate fails.
  const numberError = reservationNumberOverrideError(req.body.reservationNumber, id);
  if (numberError) return res.status(400).json(numberError);

  const { today: todayIso, nowTime } = localNow(stayClockModel.gestureNow());
  const midStayWindow = pastUnlocked ? null : enterMidStayExtrasWindow(id, req.body, todayIso, nowTime, { atArrival });
  carryStoredCustomContribs(id, req.body);
  // The window pins the baseline at the write: every pricing of this save reads the one that write will store.
  const windowEngineInputs = midStayWindow ? { arrivalExtrasBaseline: midStayWindow.engineBaseline } : {};

  // Rule 2 of specs/platforms/platform-host-statement-and-commission-vat.md may add a free line: it needs an array to land in.
  if (hasStatementOptions(req.body) && !Array.isArray(req.body.customOptions)) req.body.customOptions = [];
  // specs/resources/per-person-equipment.md rule 20 — the equipment of the stay's sessions is one option line moved by the server, by delta, from the counts typed on them.
  const equipmentLines = sessionEquipment.managedLines(db, req.body, { reservationId: id, before: equipmentBefore });
  if (equipmentLines.error) return res.status(400).json({ error: equipmentLines.error, code: 'EQUIPMENT_INVALID' });
  const {
    propertyId, clientId, startDate, endDate, adults, children, teens, babies,
    singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime,
    forceMinNights, forceMaxNights, forceCapacity, forceChangeover, forceTypedCounts, refreshPricingToCurrent,
    options: rawUpdateOptions, customOptions: reservationCustomOptions, resources: reservationResources,
  } = req.body;

  // specs/reservations/reservation-option-immutability.md rule 3 — an existing reservation is frozen: on
  // update we persist exactly the operator's submitted option set. Property defaults are NOT
  // re-merged here (they apply on CREATE only, see the create path above), so editing a
  // reservation never adds an option it did not already carry. Options the reservation does
  // carry are present in `rawUpdateOptions` and thus preserved.
  //
  // specs/tourist-tax/tourist-tax-included-services-deduction.md rules 4-5 — with ONE exception: a service
  // included in the rate (a property default marked « offerte ») that the reservation carries
  // cannot be dropped. The fiche locks its Switch ON; the server makes that a guarantee rather than
  // a UI convention, so the declared tourist-tax base can never depend on a keystroke. Still bounded
  // by what the reservation already carries — rule 3 above is untouched.
  // Multi-property-stays rules 17, 28 — on a composed stay the guard is per property: each line's own property decides what it includes.
  const restoredIncludedLines = composedStay && ['multi', 'privatization'].includes(req.body.stayCompositionMode)
    ? carriedIncludedServicesToRestore({
      leadPropertyId: propertyId,
      carriedLines: db.prepare('SELECT optionId, propertyId, COALESCE(stayWide, 0) AS stayWide FROM reservation_options WHERE reservationId = ?').all(id),
      submittedLines: rawUpdateOptions || [],
      includedPropertyIds: ((req.body.stayComposition && req.body.stayComposition.properties) || []).filter((row) => row.occupied).map((row) => Number(row.propertyId)),
      defaultsModel: propertyOptionDefaultsModel,
    })
    : [];
  const restoredIncludedOptionIds = propertyId && !composedStay
    ? carriedOfferedDefaultsToRestore({
      propertyId,
      carriedOptionIds: model.listCarriedOptionIds(id),
      submittedOptionIds: (rawUpdateOptions || []).map((o) => Number(o.optionId)),
      defaultsModel: propertyOptionDefaultsModel,
    })
    : [];
  const reservationOptions = restoredIncludedOptionIds.length + restoredIncludedLines.length > 0
    ? [
      ...(rawUpdateOptions || []),
      ...restoredIncludedOptionIds.map((optionId) => ({ optionId, quantity: 1 })),
      ...restoredIncludedLines.map((line) => ({ ...line, quantity: 1, offered: !line.stayWide })),
    ]
    : (rawUpdateOptions || []);
  const updateOfferedOptionIds = Array.from(new Set([
    ...((req.body.offeredOptionIds || []).map((optId) => Number(optId))),
    ...restoredIncludedOptionIds,
  ]));
  // Keep `req.body.options` in sync so the model layer downstream (which reads from req.body)
  // persists the submitted list.
  req.body.options = reservationOptions;

  // BABY BEDS are exempt from the bed-linen invariant (specs/linen/bed-config-in-linen-card.md §10 follow-up
  // 2026-06-08): kept regardless — they track an independent resource, priced by the engine.
  const effectiveBabyBeds = babyBeds;
  req.body.babyBeds = effectiveBabyBeds;

  const beforeAuditSnapshot = model.getAuditSnapshotFromDb(id);
  // `pastReservationLocked` gates the 14-field allowlist below. An admin drops it for this request
  // only, after « Déverrouiller cette fiche » (specs/settings/settings-rationalization.md rule 17a).
  const pastReservationLocked = stayStartedNow(id) && !pastUnlocked;

  const existingReservation = model.getForUpdate(id);
  const canReuseLockedPricing = !refreshPricingToCurrent
    && existingReservation
    // Rule 17bis of the privatization — the lead property is only where the fiche is filed: flipping it is no change of what was sold.
    && (Number(existingReservation.propertyId) === Number(propertyId) || composesStay(db, id));
  const lockedPricing = canReuseLockedPricing
    ? model.getPricingSnapshot(id)
    : { lockedNightlyBreakdown: [], lockedOptionLines: [], lockedResourceLines: [], lockedTariff: null };

  // Per-reservation opt-out of the deposit/balance split. When ON, force-zero the deposit-
  // paid fields too so the accounting export emits a single journal entry. The pricing
  // engine reads depositDisabled directly to short-circuit the deposit math.
  // See specs/payments/disable-deposit-per-reservation.md. Rule 13: an acompte a link collected stays, whatever the
  // flag the fiche still holds, and the row is written with the flag the save applied.
  const depositDisabledFlag = depositDisabledOf(id, req.body.depositDisabled);
  // The stored state is the truth for the three payment flags (see `modelPayload` below): the quote
  // is priced on it too, so the frozen-schedule branches of the engine and the row that is about to
  // be written can never disagree.
  const storedPaymentForQuote = model.getRow(id) || {};
  // specs/sas/force-item-to-complement.md rule 20 — the tax already collected stays where it was booked; a value
  // sent back unchanged is no switch, and a platform that takes the tax on arrival routes it the same way.
  const taxMovesToComplement = (req.body.touristTaxInComplement && !Number(storedPaymentForQuote.touristTaxInComplement || 0))
    || (req.body.platform !== storedPaymentForQuote.platform && platformTakesTaxOnArrival(db, req.body.platform));
  if (taxMovesToComplement && taxInComplementLockedReason(db, storedPaymentForQuote)) {
    return res.status(409).json({ error: TAX_IN_COMPLEMENT_LOCKED_MESSAGE, code: 'TOURIST_TAX_ALREADY_COLLECTED' });
  }
  if (req.body.depositDisabled && !depositDisabledFlag) {
    // The refused switch also drops what the fiche cleared along with it: the acompte keeps its amount and deadline.
    req.body.depositAmountOverride = storedPaymentForQuote.depositAmountOverride ?? null;
    req.body.depositDueDate = storedPaymentForQuote.depositDueDate ?? null;
  }
  req.body.depositDisabled = depositDisabledFlag;
  const {
    depositPaid: effectiveDepositPaid, balancePaid: effectiveBalancePaid, complementPaid: effectiveComplementPaid,
  } = storedPaymentFlagsOf(storedPaymentForQuote, depositDisabledFlag);
  const effectiveDepositPaidDate = depositDisabledFlag ? null : (storedPaymentForQuote.depositPaidDate || null);

  // specs/sas/frozen-complement-trusts-client.md §3 rules 1-2 — a collected complement is frozen at what
  // was COLLECTED, so the engine must be fed the stored amount, never the one the browser computed:
  // a client-side quote built without the mid-stay baseline puts a sale made during the stay back
  // into the arrival complement, and the accounting then credits it twice.
  const frozenComplementAmount = effectiveComplementPaid
    ? storedPaymentForQuote.complementAmount
    : req.body.complementAmount;

  // Devis-discount-line rule 8 — a stay that becomes a platform sale loses the discount it stored (the gross pin is the price), whatever the
  // fiche sent back: a stored discount is cleared at the save, never a refusal. A value typed for a platform sale is still refused by the engine.
  const stayDiscountClearedForPlatform = saleChannel(req.body.platform).platformSale && !hasStayDiscountFields(req.body)
    && Boolean(stayDiscountOf(storedPaymentForQuote));
  const engineInput = {
    db,
    propertyId: Number(propertyId),
    startDate, endDate, checkInTime, checkOutTime,
    adults, children, teens, babies,
    babyBeds: effectiveBabyBeds,
    // specs/options/baby-bed-supplement.md §3.3 — the stored row still holds the PRE-update cot count here,
    // which is exactly what decides the exemption: a reservation sold with cots keeps them free.
    bookingId: id,
    discountPercent: req.body.discountPercent,
    discountTarget: req.body.discountTarget === undefined ? (model.getRow(id) || {}).discountTarget : req.body.discountTarget,
    discountFixedAmount: fixedDiscountEuros(req.body.discountAmountCents === undefined ? (model.getRow(id) || {}).discountAmountCents : req.body.discountAmountCents),
    // Devis-discount-line rule 12: a body that does not speak of the discount leaves the stored one in force.
    stayDiscount: stayDiscountClearedForPlatform ? null : stayDiscountOf(hasStayDiscountFields(req.body) ? req.body : (model.getRow(id) || {})),
    // `lineDiscounts` ({ [lineKey]: cents }): a line discount posted by a server caller (the line API) reaches the engine as a line fact.
    lineFacts: withLineDiscounts(lineFactsForSave(id, reservationCustomOptions), req.body.lineDiscounts),
    customPrice: req.body.customPrice,
    selectedOptions: reservationOptions,
    customOptions: reservationCustomOptions,
    selectedResources: reservationResources,
    stayComposition: req.body.stayComposition,
    extraGuestSurchargeOffered: req.body.extraGuestSurchargeOffered,
    depositPaid: effectiveDepositPaid,
    balancePaid: effectiveBalancePaid,
    complementPaid: effectiveComplementPaid,
    // specs/payments/reservation-refunds.md rule 36 — a paid acompte or solde is priced on what it collected
    // (the stored amount), never on a figure the browser carried over from an earlier preview.
    // A solde paid first too (rule 46, reading of 2026-11-05): the acompte still owed is judged from the stored one.
    depositAmount: (effectiveDepositPaid || effectiveBalancePaid) ? storedPaymentForQuote.depositAmount : req.body.depositAmount,
    depositAmountOverride: req.body.depositAmountOverride,
    // specs/sas/adjustable-complement-amounts.md §3.2 rule 13 — applied last by the engine, over every
    // other branch, so it corrects even a frozen complement.
    complementAmountOverride: req.body.complementAmountOverride,
    balanceAmount: effectiveBalancePaid ? storedPaymentForQuote.balanceAmount : req.body.balanceAmount,
    complementAmount: frozenComplementAmount,
    offeredOptionIds: updateOfferedOptionIds,
    lockedNightlyBreakdown: lockedPricing.lockedNightlyBreakdown,
    // specs/pricing/tariff-recipes.md §3.2 rule 12bis — replay the tariff the reservation was SOLD
    // under. « Utiliser les tarifs actuels » (refreshPricingToCurrent) drops it with the rest of the
    // snapshot: re-pricing stays possible, but only as a deliberate act.
    lockedTariff: lockedPricing.lockedTariff,
    lockedOptionLines: lockedPricing.lockedOptionLines,
    lockedResourceLines: lockedPricing.lockedResourceLines,
    depositDisabled: depositDisabledFlag,
    platform: req.body.platform,
    touristTaxInComplement: req.body.touristTaxInComplement,
    autoOptionsInComplement: req.body.autoOptionsInComplement,
    // specs/platforms/platform-payment-entry.md + platform-commission-line.md — forward the brut (pins finalPrice)
    // and the commission (reduces the solde to the net) to the engine on SAVE, not just the live preview.
    platformCommissionAmount: req.body.platformCommissionAmount,
    // specs/platforms/platform-per-echeance-commission.md rule 3 — the engine clamps both commissions to their
    // échéance; the acompte one must reach it on SAVE too, or its clamp reads « none entered ».
    acompteCommissionAmount: req.body.acompteCommissionAmount,
    platformGrossAmount: req.body.platformGrossAmount,
    // specs/platforms/platform-extra-guest-complement.md §3.2 rules 4-6 — captured on the save that enters the
    // brut, kept while it stays entered, cleared with it.
    platformPaidGuests: resolvePlatformPaidGuests(storedPaymentForQuote, req.body),
    // specs/tourist-tax/platform-added-guests-tourist-tax.md rules 1, 7.
    platformPaidAdults: resolvePlatformPaidAdults(storedPaymentForQuote, req.body),
    platformPaidOccupants: resolvePlatformPaidOccupants(storedPaymentForQuote, req.body),
    storedTouristTaxAddedGuests: storedPaymentForQuote.touristTaxAddedGuestsAmount,
    storedTouristTaxAddedGuestsAdults: storedPaymentForQuote.touristTaxAddedGuestsAdults,
    storedTouristTaxSoldParty: storedPaymentForQuote.touristTaxSoldParty,
    // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 6 — the tourist tax the platform kept,
    // which comes back out of the brut. Forwarded on the SAVE paths too, not just the preview: the
    // fiche and the books have to price identically (the divergence platform-payment-entry had to fix).
    platformTouristTaxAmount: req.body.platformTouristTaxAmount,
    // specs/platforms/platform-deposit-toggle.md — whether this platform takes an acompte (global per platform).
    platformTakesDeposit: resolvePlatformTakesDeposit(req.body.platform),
    // specs/platforms/platform-payout-due-date.md — the platform's payout delay, which sets the solde deadline
    // at `endDate + N` instead of the guest-facing J-30.
    platformPayoutDueDays: resolvePlatformPayoutDueDays(req.body.platform),
    // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 17 — a save that leaves the stay as it
    // was sold (logement, dates, party) pins a collected tax like the preview does: a rate moved since
    // never rewrites what the guest paid. A save that changes the stay re-prices it, so the difference
    // surfaces as a trop-perçu or an amount owed (specs/payments/reservation-refunds.md rules 34-36).
    ...frozenTouristTaxInputs(db, id, req.body.refreshTouristTax || !sameStayAsSold(existingReservation, req.body)),
    ...midStayQuoteInputs(db, id),
    ...windowEngineInputs,
    // The acompte deadline was promised on the booking day: an edit never moves it (rule 4).
    ...scheduleQuoteInputs(db, id),
    // specs/pricing/pricing-components.md §3 rules 8, 54 — a sale reads the stored nights, extra guests and tax, through its seller's sale pipeline.
    ...(sale ? { storedStaySale: sale, storedSaleFigures: storedSaleFiguresOfRow(storedPaymentForQuote) } : {}),
  };
  const statementOptions = settleStatementOptions(engineInput, req.body.platformOptionsAmount);
  if (statementOptions.refusal) return res.status(400).json({ error: statementOptions.refusal.message, field: statementOptions.refusal.field, code: 'PLATFORM_OPTIONS_UNSETTLED' });
  if (!gateInsurance(res, engineInput, Number(id))) return;
  if (!sale && !atArrival && !arrivalTimeChange && !refuseMisplacedSession(res, engineInput.selectedResources, Number(id))) return;
  if (!refuseSessionConflict(res, engineInput.selectedResources, Number(id))) return;
  if (!refuseLockedSessionMove(res, engineInput.selectedResources, Number(id), undefined, {
    // A guest's move names its own session: the ticks are placed already, and only the judged heating shift passes the lock.
    confirmed: arrivalTimeChange ? Boolean(arrivalTimeChange.heatingMove) : sessionMoveLock.confirmedMove(req.body), settle: !arrivalTimeChange,
  })) return;
  req.body.options = engineInput.selectedOptions;
  let quote = calculateReservationQuote(engineInput);
  // The insurance price a plugin sets (specs/plugins/plugins-phase-3b-neat.md rule 2): same as the preview.
  quote = quotePostProcessors.applySync({ engineInput, quote, calculate: calculateReservationQuote });
  if (quote.error) return res.status(quote.status || 400).json({ error: quote.error });
  // specs/devis/devis-discount-line.md rule 5 — a refused stay discount is never saved.
  const stayDiscountRefused = stayDiscountRefusal(quote, { fromSale: Boolean(sale) });
  if (stayDiscountRefused) return res.status(400).json(stayDiscountRefused);
  // Rule 122 (loop t9 S9-2) — a sale on a stay whose open arrival complement the engine of today sets above the stored one (a stay priced before
  // 4.2.0): the note credit of a paid line offered or lowered never lands on that unstored part — the stay could not give it back, so the line
  // API owed it while the end-of-stay remainder still asked it. The part is read on the base (the stored stay before the gesture), or on this
  // run when it IS the base; the engine then credits the remainder, the solde, the acompte, as the SAS's commit does (rule 118).
  const phantomCents = sale
    ? complementCreditPhantomCents(storedPaymentForQuote, saleBase || quote, require('../../catalogue/models/extraSalesModel').openLoweredCents(id)) : 0;
  if (phantomCents > 0 && toCents(quote.noteCreditCuts && quote.noteCreditCuts.complementAmount) > 0) {
    engineInput.complementCreditPhantom = phantomCents / 100;
    quote = quotePostProcessors.applySync({ engineInput, quote: calculateReservationQuote(engineInput), calculate: calculateReservationQuote });
    if (quote.error) return res.status(quote.status || 400).json({ error: quote.error });
  }
  // specs/reservations/reservation-save-keeps-pricing.md rule 20 — priced without the snapshot, the lines still keep what they collected.
  if (existingReservation && !canReuseLockedPricing) quote = withStoredLineContribs(quote, model.getPricingSnapshot(id));

  // specs/reservations/reservation-save-keeps-pricing.md rule 1 — a save that moved no pricing input keeps the stay as
  // it was priced: money, lines, nights, snapshots and history stay put.
  // Reading of 2026-11-05 (audit R24-DB-3): a new complement adjustment is a pricing input even when the engine lands on the
  // same figure, so the correction of reservation-payment-ledger rule 67 is written, not pinned back to the stale amount.
  // `restatePricing`: a server caller changed a stored line fact the payload cannot carry (a line discount, the moment of a line) —
  // the stay is re-priced under its own price lock, as a pricing input would have done.
  const keepPricing = Boolean(existingReservation) && !refreshPricingToCurrent && !req.body.refreshTouristTax && !req.body.restatePricing
    && !complementOverrideMoved(req.body.complementAmountOverride, storedPaymentForQuote.complementAmountOverride)
    && pricingUnchangedFromStored(db, storedPaymentForQuote, quote, windowEngineInputs)
    // Loop t7 S7-3 (rule 82 reading) — only on a stay booked once 4.2.0 is installed: one booked before keeps its lines and figures on a save that
    // moved nothing (owner 2026-11-15), or the re-price drops a sold line its lodging no longer offers (stay 14: « Ménage » for an early arrival).
    && !(readsSaleLines(model.getRow(id)) && stayIsOpenForLines(id, pastReservationLocked, midStayWindow)
      && hasUnstoredAutoOption(model.listCarriedOptionIds(id), quote));
  // The plan the engine gives this save, before any pin: a dry run's base carries it, so a gesture's plan moves by its line only (pinSaleDelta).
  res.enginePreArrivalAmount = quote.preArrivalAmount;
  res.engineNoteCreditCuts = quote.noteCreditCuts;
  if (keepPricing) quote = pinStoredPricing(quote, storedPaymentForQuote);
  else if (saleBase) {
    const owedCents = require('../../catalogue/models/extraSalesModel').openLoweredCents(id);
    quote = withoutUnstoredAutoLines(pinSaleDelta(quote, storedPaymentForQuote, saleBase, { owedCents }), model.listCarriedOptionIds(id), arrivalTimeChange && arrivalTimeChange.keepEarly ? ['early_check_in'] : []);
  }
  const stayPinned = !keepPricing && Boolean(saleBase);
  // specs/payments/direct-installments.md rule 62 — a hand-set complement can never carry a closed plan's rest. Judged on the quote the save stores (after the pin): a save that moves no money cannot trip it.
  if (existingReservation) {
    const planTarget = Math.max(0, Math.round(Number(quote.preArrivalAmount || 0) * 100) - require('../../payments/utils/installmentPlan').collectedDepositCents(storedPaymentForQuote));
    const overrideRefusal = require('../../payments/utils/installmentOverrideGuard').newOverrideRefusal(db, { ...storedPaymentForQuote, id }, req.body.complementAmountOverride, { targetCents: planTarget });
    if (overrideRefusal) return res.status(overrideRefusal.status).json({ error: overrideRefusal.message, code: overrideRefusal.error });
  }
  // Adrien, 2026-10-29: a custom line renamed alone saves its text, nothing is re-priced.
  const renamedLines = customTextChangesOf(id, reservationCustomOptions);
  const customTextChanges = keepPricing ? renamedLines : [];
  // In the extras window of a started fiche the lines are keyed by their text in the end-of-stay
  // complement and the arrival baseline: a rename there is refused, with its own message.
  if (midStayWindow && renamedLines.length > 0) {
    return res.status(400).json({ error: ARRIVAL_LINE_RENAME_MESSAGE, code: 'ARRIVAL_LINE_RENAME' });
  }
  // Rule 123 (loop t11 S11-1) — a free line a note or a collected platform complement paid keeps its label, whatever the window.
  const renameRefusal = renamedLines.length > 0 ? paidLineJudgment.paidLineRenameRefusal(db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id)), renamedLines) : null;
  if (renameRefusal) return res.status(renameRefusal.status).json(renameRefusal.body);
  // Rule 123 (loop t12 S12-1) — nor onto the label of another free line of the stay: two lines would share one key, one payment.
  const takenRefusal = renamedLines.length > 0 ? paidLineJudgment.labelTakenRefusal(reservationCustomOptions, renamedLines) : null;
  if (takenRefusal) return res.status(takenRefusal.status).json(takenRefusal.body);

  // specs/platforms/platform-payout-due-date.md §3.5 rule 38 — a started or finished stay keeps the solde
  // deadline it was stored with. « Existing rows re-derive on their next save » (§3.0 arbitrage) can
  // never apply to them: the deadline is not in the locked-fields allowlist below, so the re-derivation
  // turns every later edit — entering the platform payment, ticking a paid flag — into a 400.
  if (pastReservationLocked && storedPaymentForQuote.balanceDueDate) {
    quote.balanceDueDate = storedPaymentForQuote.balanceDueDate;
  }

  // specs/payments/reservation-payment-ledger.md rule 21 — the amounts the ledger sets are validated again
  // here, so a crafted request meets the same refusal as the row editor. New writes only: an override
  // stored before this rule and clamped since by a price drop is left as it is (rule 17).
  const ledgerRefusal = ledgerAmountRefusal({ body: req.body, stored: storedPaymentForQuote, quote, engineInput });
  if (ledgerRefusal) return res.status(400).json({ error: ledgerRefusal, code: 'LEDGER_AMOUNT_REFUSED' });

  // specs/linen/bed-config-in-linen-card.md §3 rules 7 and 12 — invariant on save: zero single/double bed
  // counts when the lines the engine kept carry no bed-linen option (no linen contract). Read on the
  // persisted lines, not the payload, so an option the engine drops takes the beds with it.
  // An unpriced save keeps the lines it stored, so the invariant reads those, not the engine's derivation.
  const bedLinenIncluded = hasBedLinenOption(keepPricing
    ? db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?').all(id)
    : quote.optionLines);
  const effectiveSingleBeds = bedLinenIncluded ? singleBeds : 0;
  const effectiveDoubleBeds = bedLinenIncluded ? doubleBeds : 0;
  req.body.singleBeds = effectiveSingleBeds;
  req.body.doubleBeds = effectiveDoubleBeds;

  const afterAuditSnapshot = buildAuditSnapshotFromPayload(req.body, quote);
  if (keepPricing) Object.assign(afterAuditSnapshot, {
    optionsSignature: beforeAuditSnapshot.optionsSignature, resourcesSignature: beforeAuditSnapshot.resourcesSignature,
  });
  if (midStayWindow && !keepPricing) {
    // An open arrival key (rule 102 d) is the door's to change: an offered line's floor is no floor there.
    const violations = arrivalExtrasViolations(
      midStayWindow.baseline, midStayWindow.beforeLines, [...(quote.optionLines || []), ...(quote.resourceLines || [])],
    ).filter((violation) => !midStayWindow.openKeys.includes(violation.key));
    if (violations.length > 0) {
      return res.status(400).json({ error: ARRIVAL_EXTRAS_FROZEN_MESSAGE, code: 'ARRIVAL_EXTRAS_FROZEN', lines: violations });
    }
  }
  // specs/sas/mid-stay-extras-to-end-of-stay-complement.md rule 20, reading of 2026-11-05 (audit R23 N4) — D9 makes the end-of-stay
  // complement exist before arrival. Once collected nothing can claim a rise: same refusal as a started stay.
  // Reading of 2026-11-06 (audit R26 MEDIUM 1) — a started, still locked fiche too, below: its price adjustments
  // (discount, final price) are allowed fields. There only the part of the rise no unpaid bucket takes on is refused
  // (reading of 2026-11-06, audit R26 finding 1): a checked-out stay with its solde open claims the rise on it.
  const started = stayStartedNow(id);
  const endOfStayCollected = Number(storedPaymentForQuote.endOfStayComplementPaid || 0) === 1 || Number(storedPaymentForQuote.endOfStayComplementPaidCash || 0) === 1;
  const raisesCollectedStay = endOfStayCollected
    && round2(Number(quote.finalPrice || 0) + Number(quote.touristTaxTotal || 0)) > round2(Number(storedPaymentForQuote.finalPrice || 0) + Number(storedPaymentForQuote.touristTaxTotal || 0));
  if (!started && raisesCollectedStay) {
    return res.status(400).json({ error: MID_STAY_EXTRAS_CLOSED_MESSAGE, code: 'MID_STAY_EXTRAS_CLOSED' });
  }
  // specs/settings/settings-rationalization.md rule 35 (D21, Adrien, 2026-11-06) — the admin unlock of a started stay
  // exists to correct the amounts expected from the platforms: a save that moves the final price or the tourist tax is refused.
  if (started && pastUnlocked) {
    const unlockedRefusal = unlockedPriceRefusal(storedPaymentForQuote, quote, {
      storedLines: model.readExtraLinesWithQuantity(id),
      quoteLines: [...(quote.optionLines || []), ...(quote.resourceLines || [])],
    });
    if (unlockedRefusal) return res.status(409).json(unlockedRefusal);
  }
  // specs/payments/reservation-refunds.md rule 52, reading of 2026-11-05 (audit R23 L6) — a paid complement adjusted down lowers what stays collected too.
  // Reading of 2026-11-05 (audit R24-DB-2): « Sans acompte » on a paid acompte takes its mark back.
  const depositTakenBack = depositDisabledFlag && Number(storedPaymentForQuote.depositPaid || 0) === 1 ? { depositPaid: 0 } : {};
  // specs/payments/direct-installments.md rule 64 — « Sans acompte » takes the collected acompte back like an untick: refused beside a plan (rule 60).
  if (depositTakenBack.depositPaid === 0 && Number(storedPaymentForQuote.installmentsTarget || 0) > 0) {
    return res.status(409).json({ error: PLAN_ACOMPTE_TAKEN_BACK, code: 'INSTALLMENTS_IN_PLACE' });
  }
  // Loop r3 prod-data-r3-1 — a platform change on a closed stay (started, or any money collected) never moves its price, its tax or a paid bucket.
  if (existingReservation && req.body.platform != null && (started || carriesMoney(db, id))) {
    const switchRefusal = platformSwitchRefusal(storedPaymentForQuote, quote, req.body.platform, db);
    if (switchRefusal) return res.status(409).json(switchRefusal);
  }
  const adjustRefusal = untickRefusal(storedPaymentForQuote, { ...adjustedComplementChanges(req.body), ...depositTakenBack }, refundsModel.listByReservation(id));
  if (adjustRefusal) return res.status(adjustRefusal.status).json(adjustRefusal.body);
  // specs/payments/mixed-method-payments.md rule 43 — a split acompte matched at the bank is not taken back by « Sans acompte ».
  const reconciledTakeBack = paymentSettlementService.takeBackReconciledRefusal(storedPaymentForQuote, depositTakenBack);
  if (reconciledTakeBack) return res.status(reconciledTakeBack.status).json(reconciledTakeBack.body);
  if (pastReservationLocked) {
    const allowedLockedFields = new Set([
      'clientId', 'platform', 'touristTaxRate', 'touristTaxTotal', 'discountPercent', 'finalPrice',
      'extraGuestSurchargeOffered', 'platformPaidGuests', 'depositAmount', 'balanceAmount', 'depositPaid', 'balancePaid',
      // The acompte typed in the ledger moves `depositAmount`, which is allowed; the override that
      // carries it is audited since the 2026-10-27 review (reservation-history-granular-diff rule 13).
      'depositAmountOverride',
      // The caution columns left this list with specs/payments/reservation-payment-ledger.md rule 13: the save
      // carries the stored values back, only the payment PATCH changes them.
      // `depositDisabled` is allowed on past reservations too — an admin may realise after
      // the fact that a booking was platform-handled and should never have had a deposit.
      // See specs/payments/disable-deposit-per-reservation.md §3.6.
      'depositDisabled',
      // Force-item routing toggles can still be flipped on a past-locked reservation: they only
      // shuffle money between buckets (Acompte/Solde/Complément), not the underlying total. The
      // accounting export needs them to stay editable so the operator can correct miscategories
      // discovered later, once the payment holding the tax is unticked (rule 20). See specs/sas/force-item-to-complement.md §7.
      'touristTaxInComplement',
    ]);
    // specs/sas/mid-stay-extras-on-locked-fiche.md rule 9 — the extras and what they move on the row.
    if (midStayWindow) {
      ['totalPrice', 'optionsSignature', 'resourcesSignature', 'singleBeds', 'doubleBeds']
        .forEach((field) => allowedLockedFields.add(field));
    }
    // Rule 8 — the guest who is late says a later hour: the hour is the only field this gesture adds, the module has judged it.
    if (arrivalTimeChange) allowedLockedFields.add('checkInTime');
    const forbiddenChanges = computeAuditChanges(beforeAuditSnapshot, afterAuditSnapshot)
      .filter((change) => !allowedLockedFields.has(change.field));
    if (!midStayWindow) customTextChanges.forEach(() => forbiddenChanges.push({ field: 'optionsSignature' }));
    const extrasFields = new Set(['optionsSignature', 'resourcesSignature']);
    const collected = midStayExtrasWindow(storedPaymentForQuote, todayIso, nowTime, stayStartedNow(id)).extrasClosedReason === 'endOfStayCollected';
    if (collected && forbiddenChanges.length > 0 && forbiddenChanges.every((change) => extrasFields.has(change.field))
      && extrasContentChanged(model.readExtraLinesWithQuantity(id), [...(quote.optionLines || []), ...(quote.resourceLines || [])])) {
      return res.status(400).json({ error: MID_STAY_EXTRAS_CLOSED_MESSAGE, code: 'MID_STAY_EXTRAS_CLOSED' });
    }
    if (forbiddenChanges.length > 0) {
      return res.status(400).json({
        error: 'Cette réservation est passée ou en cours. Seuls le client, la plateforme, les ajustements de prix et les statuts de paiement/caution peuvent encore être modifiés.',
        code: 'PAST_RESERVATION_LOCKED',
      });
    }
    const savedPlatform = req.body.platform != null ? req.body.platform : storedPaymentForQuote.platform;
    // Audit R27-RES-1 — the trop-perçu still open before the save is money collected: it claims a rise up to its amount.
    if (raisesCollectedStay
      && unclaimedRise(storedPaymentForQuote, quote, {
        planClaim: installments.planClaimOf(id, quote, savedPlatform),
        openOverpayment: (storedOverpayment(id) || { overpaymentTtc: 0 }).overpaymentTtc,
      }) > 0) {
      return res.status(400).json({ error: MID_STAY_EXTRAS_CLOSED_MESSAGE, code: 'MID_STAY_EXTRAS_CLOSED' });
    }
  }

  // specs/reservations/platform-stays-always-saveable.md rules 2, 3, 8 — a platform stay, and a save that moves neither the
  // dates, the property nor the party, never re-judge the stay's shape or the capacity (moved is read against the STORED row).
  const judgement = judgeStayRules({
    quote,
    platform: req.body.platform,
    movement: stayMovement(existingReservation, { ...req.body, propertyId, startDate, endDate, adults, children, teens, babies }),
  });
  // Rule 9 of specs/pricing/pricing-components.md — a sale never re-judges the stay's shape (`staySale` reports no breach either).
  if (judgement.blocks.minNights && !forceMinNights && !pastReservationLocked && !sale) {
    return res.status(409).json({
      error: `Cette réservation comporte ${quote.nights} nuit(s), inférieur au minimum requis (${quote.requiredMinNights}).`,
      code: 'MIN_NIGHTS', requiredMinNights: quote.requiredMinNights, nights: quote.nights, minNightsRules: quote.minNightsRules,
    });
  }
  if (judgement.blocks.maxNights && !forceMaxNights && !pastReservationLocked && !sale) {
    return res.status(409).json(maxNightsErrorPayload(quote));
  }
  if (judgement.blocks.changeover && !forceChangeover && !pastReservationLocked && !sale) {
    return res.status(409).json(changeoverErrorPayload(quote));
  }
  // Rule 23 (owner O-10) — a paid line lowered is refused until the operator confirms; the confirmed excess is then owed back.
  // Owner reading 2026-11-16: offering or removing an UNPAID line is never refused for the excess it leaves — it grows the
  // trop-perçu by that much, refunded through the usual path, and opens no `lineLowered` obligation.
  // Loop t5 S5-1 — the refusal is answered after the write is played (and rolled back): a paid line the save removes is refused for what it is
  // (LINE_PAID, never a trop-perçu to confirm first).
  let confirmedLowering = false;
  let overpaidRefusal = null;
  if (!unpaidLine && !req.body.forceOverpayment) {
    overpaidRefusal = overpaymentIntroducedBy(id, quote, windowEngineInputs);
  } else if (!unpaidLine) {
    confirmedLowering = Boolean(overpaymentIntroducedBy(id, quote, windowEngineInputs));
  }
  if (!forceTypedCounts && !pastReservationLocked) {
    const typedAlerts = alertsForQuote(quote, req.body, rawUpdateOptions, model.getRow(id));
    if (typedAlerts.length > 0) return res.status(409).json(typedCountsErrorPayload(typedAlerts));
  }

  const nightBlocks = getNightBlocksFromTimes(checkInTime, checkOutTime);

  if (!pastReservationLocked) {
    // specs/reservations/edit-reservation-blocked-by-overlap.md — on an EXISTING reservation, only run a guard
    // when the edit actually touched what that guard protects. A finance-only edit (e.g. entering the
    // platform payment) on a reservation that already overlaps another or already exceeds capacity
    // (common on iCal imports) must NOT be rejected — the conflict pre-exists and isn't introduced by
    // this save. Moving the reservation INTO a conflict (changing dates/place/occupancy) still validates.
    const prev = existingReservation || {};
    const sameNum = (a, b) => Number(a || 0) === Number(b || 0);
    const sameStr = (a, b) => String(a == null ? '' : a) === String(b == null ? '' : b);
    // Rule 5 — the check-in/out TIMES and the baby-bed count are part of the comparison, on their
    // EFFECTIVE value: older iCal imports stored NULL times (and NULL bed counts) and the fiche fills
    // them from the property defaults on load, so a NULL time compares as the property's default and a
    // NULL baby-bed count as « not set ». A phantom change on every edit of an imported reservation is
    // what the comparison must not see; a departure moved to 18:00 is what it must.
    const defaultTimes = model.getPropertyDefaultTimes(propertyId) || {};
    const sameTime = (stored, posted, fallback) => sameStr(stored || fallback, posted || fallback);
    const placementUnchanged = existingReservation
      && sameNum(prev.propertyId, propertyId)
      && sameStr(prev.startDate, startDate) && sameStr(prev.endDate, endDate)
      && sameTime(prev.checkInTime, checkInTime, defaultTimes.checkInTime)
      && sameTime(prev.checkOutTime, checkOutTime, defaultTimes.checkOutTime);
    const occupancyUnchanged = existingReservation
      && sameNum(prev.propertyId, propertyId)
      && sameNum(prev.adults, adults) && sameNum(prev.children, children)
      && sameNum(prev.teens, teens) && sameNum(prev.babies, babies)
      && (prev.babyBeds == null || sameNum(prev.babyBeds, effectiveBabyBeds))
      // Rule 2 of edit-reservation-blocked-by-overlap — the bed counts are part of the comparison too, on the same footing as the
      // cots: a NULL count (an import) is « not set », and a stored excess sent back unchanged is not a move.
      && (prev.singleBeds == null || sameNum(prev.singleBeds, effectiveSingleBeds))
      && (prev.doubleBeds == null || sameNum(prev.doubleBeds, effectiveDoubleBeds));

    // Same logic as the `create` flow: lift the model-level "no past startDate" guard when the
    // admin unlocked the fiche, so a past startDate can be kept while editing unrelated fields.
    if (!placementUnchanged) {
      const validationError = model.validateAvailability(
        propertyId, startDate, endDate, checkInTime, checkOutTime, id, nightBlocks,
        { allowPastDates: pastUnlocked },
      );
      if (validationError) return res.status(409).json(validationError);
    }

    // The guest capacity follows the judgement (a platform stay switched to direct is judged again with the same party); the beds part
    // of `checkCapacity` runs on every move of the occupancy or the channel, and only the operator's « Forcer l'enregistrement » (`forceCapacity`) lifts it (composed-stay-solo-parity rule 7).
    // A stay a plugin composes was placed property by property when the plugin judged the body: the lead property's capacity and cots are not its own.
    if (!composedStay && (!occupancyUnchanged || judgement.capacityJudged)) {
      const capacityError = checkCapacity({
        propertyId, adults, children, teens, babies,
        singleBeds: effectiveSingleBeds, doubleBeds: effectiveDoubleBeds,
        forceCapacity: forceCapacity || !judgement.capacityJudged,
        forceBeds: Boolean(forceCapacity),
      });
      if (capacityError) return res.status(400).json({ error: capacityError });
    } else if (!composedStay && (!sameNum(prev.singleBeds, effectiveSingleBeds) || !sameNum(prev.doubleBeds, effectiveDoubleBeds))) {
      // A NULL stored count (an import) is « not set » for the comparison above, so a raise from NULL must still meet the beds
      // guard: NULL reads as 0 here, only the beds part runs, and a stored excess sent back unchanged is not a move.
      const bedsError = checkCapacity({
        propertyId, adults, children, teens, babies,
        singleBeds: effectiveSingleBeds, doubleBeds: effectiveDoubleBeds, forceCapacity: true, forceBeds: Boolean(forceCapacity),
      });
      if (bedsError) return res.status(400).json({ error: bedsError });
    }

    // specs/tech/reservations-backend-mvc.md rule 17 — the cots are held on a range, so moving it is judged too.
    const cotRangeUnchanged = existingReservation
      && sameNum(prev.propertyId, propertyId)
      && sameStr(prev.startDate, startDate) && sameStr(prev.endDate, endDate);
    if (!occupancyUnchanged || !cotRangeUnchanged) {
      const babyError = checkBabyBeds({ propertyId, startDate, endDate, children, babies, babyBeds: effectiveBabyBeds, excludeId: id, stockPropertyIds: composedStay ? req.body.stockPropertyIds : null });
      if (babyError) return res.status(400).json({ error: babyError });
    }
  }

  const nextIcalSyncLocked = computeNextIcalSyncLocked(existingReservation);
  // Build the model payload — same as req.body, but with the depositPaid* fields force-
  // zeroed when depositDisabled is on. The pricing engine already collapsed depositAmount
  // to 0 above; this prevents an inconsistent persisted state where the deposit is
  // "disabled" yet still flagged paid (which would re-emit a phantom journal entry).
  // See specs/payments/disable-deposit-per-reservation.md.
  //
  // specs/payments/single-payment-from-the-fiche.md rule 11bis — and the three payment flags come from the
  // STORED row, never from the browser. They are not form fields: « Marquer solde payé », the SAS and
  // « Encaisser en une fois » each write them through their own endpoint, and the form only mirrors
  // what they wrote. A save therefore carries them back UNCHANGED at best — and STALE at worst, when
  // the fiche was loaded before the money was recorded. Echoing a stale copy back un-paid a bucket
  // that had really been collected, and un-paying a bucket dissolves the single payment that named
  // it: measured in production on réservation 22281 (2026-08-31), where « Encaisser en une fois »
  // followed by « Enregistrer » lost the group every single time.
  const storedPayment = model.getRow(id) || {};
  const modelPayload = {
    ...req.body,
    depositPaid: Number(storedPayment.depositPaid || 0) === 1,
    depositPaidDate: storedPayment.depositPaidDate || null,
    balancePaid: Number(storedPayment.balancePaid || 0) === 1,
    balancePaidDate: storedPayment.balancePaidDate || null,
    complementPaid: Number(storedPayment.complementPaid || 0) === 1,
    complementPaidDate: storedPayment.complementPaidDate || null,
    ...(stayDiscountClearedForPlatform ? { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null } : {}),
    // …except the one flag this save legitimately owns: disabling the deposit force-zeroes it, so the
    // accounting stops emitting a phantom entry for an échéance that no longer exists.
    ...(depositDisabledFlag ? { depositPaid: false, depositPaidDate: null } : {}),
  };
  // The row, its lines and its history land together: a refused resource (409) must not leave the
  // lines half rewritten (specs/sas/mid-stay-extras-on-locked-fiche.md).
  let lineIdsBefore = null;
  // Rules 23, 104 (loop t5 S5-1) — one judgment of a paid line offered, lowered or removed, whichever screen saved: taken before the write, answered after it.
  const paidLines = paidLineJudgment.begin(db, id);
  const writeAll = () => {
    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 3 — capture the baseline BEFORE the
    // lines are replaced: the state the reservation had entering this save is exactly « what was sold
    // by the time the guest arrived », so an extra added in this very save is detected as mid-stay.
    // After every refusal of the save: a refused or previewed save writes nothing. The engine above read
    // the very baseline this stores (`resolveArrivalExtrasBaseline` synthesizes it).
    if (midStayWindow && midStayWindow.started) model.captureArrivalExtrasBaseline(id);
    else model.captureArrivalExtrasBaselineIfDue(id);
    model.updateReservation(id, modelPayload, quote, nightBlocks, nextIcalSyncLocked, { keepPricing, stayPinned });
    model.storePlatformOptionsAmount(id, req.body.platformOptionsAmount);
    if (!keepPricing) writePricedLines();
    staySeams.persist(id, req.body, quote, db);
    // Rule 102 — the open arrival complement's keys hold, in the baseline, what its arrival lines hold once written.
    if (!keepPricing && midStayWindow && midStayWindow.rebaseKeys.length) model.rebaseArrivalExtrasKeys(id, midStayWindow.rebaseKeys);
    else if (customTextChanges.length > 0) model.renameCustomOptions(id, customTextChanges);
    const changes = computeAuditChanges(beforeAuditSnapshot, afterAuditSnapshot);
    if (stayDiscountClearedForPlatform) {
      const at = changes.findIndex((change) => change.field === 'stayDiscount');
      const removed = { field: 'stayDiscount', label: 'Réduction sur le séjour retirée', from: at >= 0 ? changes[at].from : stayDiscountHistoryText(stayDiscountOf(storedPaymentForQuote)), to: 'séjour plateforme' };
      if (at >= 0) changes[at] = removed; else changes.push(removed);
    }
    customTextChanges.forEach(({ from, to }) => changes.push({ field: 'customOptionText', label: 'Prestation libre', from, to }));
    // specs/payments/reservation-payment-ledger.md rule 23 — an amount set from the ledger reads as such.
    const ledgerChange = ledgerHistoryChange({ body: req.body, stored: storedPaymentForQuote, quote });
    if (ledgerChange) changes.unshift(ledgerChange);
    if (existingReservation && String(existingReservation.sourceType || '') === 'ical' && Number(existingReservation.icalSyncLocked || 0) !== 1 && nextIcalSyncLocked === 1) {
      changes.push({ field: 'icalSyncLocked', label: 'Synchronisation iCal', from: 'Active', to: 'Verrouillée après modification manuelle' });
    }
    if (changes.length > 0) model.addHistoryEntry(id, 'update', changes);
  };
  const writePricedLines = () => {
    // specs/payments/direct-installments.md rules 7, 8, 13 — the plan follows the new total. A line gesture that leaves the plan where it stands
    // writes no instalment row (pricing-components rule 93).
    // Rule 60 — beside a collected acompte the plan plus the acompte make the pre-arrival amount; rule 54 — a closed plan holds its
    // own installments and leaves the rest to the arrival complement: what it stands for is the target it was last made for.
    // Rule 70 — the skip reads the very bucket the sale helpers pin (`storedPlanBucketCents`), so a lowering never leaves a stale target behind.
    const planCents = () => require('../../payments/utils/installmentPlan').storedPlanBucketCents(
      db.prepare('SELECT depositPaid, depositPaidCash, depositAmount, balanceAmount, installmentsTarget FROM reservations WHERE id = ?').get(id) || {});
    if (!(saleBase && Math.round(Number(quote.preArrivalAmount || 0) * 100) === planCents())) installments.syncAfterSave(id, quote);

    // Nights are never rewritten on a locked fiche, but its extras are while the window is open.
    const writesExtras = !pastReservationLocked || Boolean(midStayWindow);
    // specs/accounting/accounting-books-the-money-collected.md rule 17 (D11) — what the lines hold of the booked entries, before they go.
    const contribLinesBefore = writesExtras ? contribLinesOf(db, id) : null;
    lineIdsBefore = writesExtras ? require('../../catalogue/models/extraSalesModel').lineIds(id) : null;
    if (writesExtras && reservationOptions) model.replaceOptions(id, withPostedLineIds(quote.optionLines, reservationOptions, 'optionId'));
    if (writesExtras) {
      const sasOriginLabels = model.sasOriginCustomLabels(id);
      const carriedCustomLines = model.deleteCustomOptions(id) || [];
      // Rule 94 reading (loop t16 S16-3 b) — only the rows the posted lines name carry their identity over: a line the fiche appends never
      // takes, by its text, the number, discount and money of a row this save removes. Rule 79 reading (loop t17 D17-1) — the writer takes
      // the row the judges' matcher chose over the posted lines, never a text comparison of its own.
      if (reservationCustomOptions) {
        model.insertCustomOptions(id, pricedCustomLinesNamingRows(reservationCustomOptions, quote.optionLines, carriedCustomLines), sasOriginLabels, carriedCustomLines);
      }
    }
    if (!pastReservationLocked && !stayPinned) model.replaceNights(id, quote.nightlyBreakdown);
    // specs/pricing/tariff-recipes.md §3 rule 62 — the tariff snapshot follows the nights it describes:
    // a night added, or a stay repriced because its arrival moved (rule 57), is stored with the season
    // it was priced under, so the next save replays exactly what this one stored. Rule 66: it also
    // follows the option lines (their consumed free units), so a locked fiche whose mid-stay window
    // rewrites its extras refreshes it too — its nights come from the lock either way.
    if (writesExtras) model.refreshTariffSnapshot(id, quote.tariffSnapshot);

    if (writesExtras && reservationResources) {
      const postedResources = withPostedLineIds(quote.resourceLines, reservationResources, 'resourceId');
      const carried = model.deleteResources(id, postedResources);
      const resourceError = insertResourceLines(id, { ...quote, resourceLines: postedResources }, { propertyId, startDate, endDate, excludeId: id, carried });
      if (resourceError) throw new CreationRefused(resourceError);
    }

    if (contribLinesBefore) recordRemovedLineContribs(db, id, contribLinesBefore);

    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.4 rule 11 — the engine has computed what was
    // sold during the stay; store it as the mid-stay lines of the end-of-stay complement (the SAS-owned
    // lines are preserved, the amount is re-totalled). Frozen once that complement is collected.
    model.syncMidStayComplement(id, quote.midStayExtrasLines);
    // Accounting rule 19 — a tax that rose with no entry to carry it (the complement collected, the end-of-stay one synced just above) is settled the day of the save.
    settleTaxFall(db, id);

    // specs/sas/adjustable-complement-amounts.md §3.6 rule 36 — same ventilation, recomputed at every save
    // so a new option or a re-priced line moves the postes, never the announced total.
    model.syncComplementAllocation(id, { autoAmount: quote.complementAmountAuto });
    syncLoweredObligations(id, quote, { confirmed: confirmedLowering, lineDiscounts: req.body.lineDiscounts });
    const paidLineRefusal = paidLines.finish({ overpaid: Boolean(overpaidRefusal), forced: Boolean(req.body.forceOverpayment), lineDiscounts: req.body.lineDiscounts });
    // Loop t6 B6-2 (rule 106 b) / loop t8 UI8-2 (rule 113) — the judgment's trop-perçu is split by poste and means as the ledger row's:
    // read after the write, from the stay as it now stands, so the refund dialog opens on « Prestations complémentaires » with its cash part.
    if (paidLineRefusal && paidLineRefusal.body && paidLineRefusal.body.code === 'OVERPAID') {
      Object.assign(paidLineRefusal.body, judgedOverpaymentOf(id, quote, Number(paidLineRefusal.body.overpaymentTtc || 0)));
    }
    if (paidLineRefusal) throw new CreationRefused(paidLineRefusal);
    if (overpaidRefusal) throw new CreationRefused({ status: 409, body: overpaidRefusal });
  };
  try {
    if (typeof db.transaction === 'function') db.transaction(writeAll)(); else writeAll();
  } catch (err) {
    if (err instanceof CreationRefused) return res.status(err.refusal.status).json(err.refusal.body);
    throw err;
  }

  res.json({ ok: true, reservationNumber: model.getReservationNumber(id) });
  if (!silent) emitPluginEvent('reservation.updated', { reservationId: Number(id) });
  publishCancelledLines(id, lineIdsBefore);
}

// specs/pricing/pricing-components.md rule 55 — the lines a save removed leave as an event, after the commit (an observer, never part of the save).
function publishCancelledLines(reservationId, before) {
  if (!before) return;
  const extraSalesModel = require('../../catalogue/models/extraSalesModel');
  const after = extraSalesModel.lineIds(reservationId);
  const refs = [...before].filter((ref) => !after.has(ref));
  if (refs.length) require('../ports/eventPublisher').publish('extraSale.lineCancelled', { reservationId: Number(reservationId), refs });
}

// specs/sas/reception-sas-today-only.md §3.2 rule 6 — reception may flip the status toggles only on the
// DAY concerned: « Prêt » / « Arrivé » follow the arrival window, « Parti » the departure one. Unlike
// the SAS itself, a committed SAS does NOT lock them (fixing a mis-tick is not a re-edit). Returns
// the blocking reason ('past' | 'future') or null when the write is allowed.
function receptionStatusLock(reservationId, body, now = new Date()) {
  const row = model.getRow(reservationId);
  if (!row) return null; // unknown reservation → let the regular 404 answer.
  const touchesArrival = body.checkInReady !== undefined || body.checkInDone !== undefined;
  const touchesDeparture = body.checkOutDone !== undefined;
  if (touchesArrival && !isWithinSasWindow(row.startDate, now)) {
    return sasLockReason({ stay: row, side: 'arrival', doneAt: null, now });
  }
  if (touchesDeparture && !isWithinSasWindow(row.endDate, now)) {
    return sasLockReason({ stay: row, side: 'departure', doneAt: null, now });
  }
  return null;
}

const PAID_DATE_FIELDS = [
  ['depositPaid', 'depositPaidDate'],
  ['balancePaid', 'balancePaidDate'],
  ['complementPaid', 'complementPaidDate'],
  ['endOfStayComplementPaid', 'endOfStayComplementPaidDate'],
  ['cautionReceived', 'cautionReceivedDate'],
  ['cautionReturned', 'cautionReturnedDate'],
];
const PAID_CASH_FIELDS = { complementPaid: 'complementPaidCash', endOfStayComplementPaid: 'endOfStayComplementPaidCash' };
const PAYMENT_FLAG_FIELDS = [
  ...PAID_DATE_FIELDS.map(([flag]) => flag),
  'complementPaidCash', 'endOfStayComplementPaidCash',
  'complementDeferredToCheckout', 'checkInReady', 'checkInDone', 'checkOutDone',
];

/**
 * Rule 68 (D20) — a PATCH that would turn an unsettled end-of-stay complement into a collected one, before the
 * check-out: its own mark (books or caisse interne), or the arrival complement ticked while it is deferred to
 * the check-out (rule 8 of defer-arrival-complement-to-checkout settles both together). A mark sent on a
 * complement already settled is not a collection and is left to the other guards.
 */
function endOfStayMarkRefusal(row, body, today) {
  if (endOfStaySettled(row)) return null;
  // The PATCH applies « Percevoir en fin de séjour » before the complement mark: the deferral it reads is the one sent.
  const deferral = body.complementDeferredToCheckout === undefined ? {} : { complementDeferredToCheckout: body.complementDeferredToCheckout ? 1 : 0 };
  const changes = paymentPatchChanges({ ...row, ...deferral }, body, today);
  if (!endOfStaySettled(changes)) return null;
  return endOfStayCollectRefusal(row, { today });
}

const PLAN_ACOMPTE_TAKEN_BACK = 'Échéancier en place : supprimer l’échéancier d’abord.';

/**
 * specs/payments/reservation-payment-ledger.md — the guards of a payment mark:
 *   - rule 9: every recorded date is a real day, not in the future (« not before the booking » is not
 *     applied: reservations typed after the fact carry a later `createdAt` than their payments);
 *   - rule 11: `expectedAmountCents` is the amount the operator saw; it must equal the stored one;
 *   - rule 12: the caution is returned only once received, and not before its receipt.
 * Returns `{ status, body }` or null.
 */
function paymentMarkRefusal(row, body, today) {
  // Rule 66 — a payment flag is true / false / 1 / 0: `Boolean("false")` booked money that never came.
  // The accepted shapes are normalised to booleans, so `1` marks exactly what `true` marks.
  const flagRefusal = (holder, field) => {
    if (!holder || typeof holder !== 'object' || holder[field] === undefined) return null;
    const value = holder[field];
    if (value !== true && value !== false && value !== 1 && value !== 0) {
      return { status: 400, body: { error: 'Valeur invalide.', code: 'INVALID_PAYMENT_FLAG', field } };
    }
    holder[field] = value === true || value === 1;
    return null;
  };
  for (const field of PAYMENT_FLAG_FIELDS) {
    const refusal = flagRefusal(body, field);
    if (refusal) return refusal;
  }
  for (const holder of [body.adjustMidStayNote, body.settleMidStayNote]) {
    const refusal = flagRefusal(holder, 'cash');
    if (refusal) return refusal;
  }
  // specs/sas/defer-arrival-complement-to-checkout.md rule 23 — never deferred over an end of stay already collected.
  {
    const refusal = body.complementDeferredToCheckout === undefined ? null : deferralRefusal(row, body.complementDeferredToCheckout);
    if (refusal) return refusal;
  }
  // Rule 25 — the end of stay the merged card holds is collected with its arrival part, never alone; read on the deferral sent.
  {
    const deferral = body.complementDeferredToCheckout === undefined ? {} : { complementDeferredToCheckout: body.complementDeferredToCheckout ? 1 : 0 };
    const refusal = endOfStayAloneRefusal({ ...row, ...deferral }, body);
    if (refusal) return refusal;
  }
  // specs/payments/direct-installments.md rule 35 — a stay with a plan is collected installment by installment.
  const hasPlan = Number(row.installmentsTarget || 0) > 0;
  if (hasPlan && (body.depositPaid === true || body.balancePaid === true)) {
    return { status: 409, body: { error: 'Un échéancier remplace l’acompte et le solde : marquer les échéances.', code: 'INSTALLMENTS_IN_PLACE' } };
  }
  // Loop r1 C10 — the caisse-interne ticks of the acompte and the solde are the same gesture, and an acompte collected beside the plan
  // (rule 60) is never taken back while the plan stands: the plan's target was cut from it.
  if (hasPlan) {
    const cashTicked = ['depositPaidCash', 'balancePaidCash'].some((field) => body[field] === true && Number(row[field] || 0) !== 1);
    const acompteTakenBack = ['depositPaid', 'depositPaidCash'].some((field) => body[field] === false && Number(row[field] || 0) === 1);
    if (cashTicked) {
      return { status: 409, body: { error: 'Un échéancier remplace l’acompte et le solde : marquer les échéances.', code: 'INSTALLMENTS_IN_PLACE' } };
    }
    if (acompteTakenBack) {
      return { status: 409, body: { error: PLAN_ACOMPTE_TAKEN_BACK, code: 'INSTALLMENTS_IN_PLACE' } };
    }
  }
  for (const [flagField, dateField] of PAID_DATE_FIELDS) {
    if (body[dateField] === undefined || body[dateField] === null || body[dateField] === '') continue;
    // Rule 66 — a date rides its mark: sent with an unticked one, it is dropped, so it can never be written.
    const cashField = PAID_CASH_FIELDS[flagField];
    if (body[flagField] !== true && !(cashField && body[cashField] === true)) { delete body[dateField]; continue; }
    if (typeof body[dateField] !== 'string') {
      return { status: 400, body: { error: 'Date invalide.', code: 'INVALID_PAYMENT_DATE', field: dateField } };
    }
    // Rule 13 — a mark sent back with the date the row already stores is not re-judged; the stored value is kept.
    if (Number(row[flagField] || 0) === 1 && String(row[dateField] || '').slice(0, 10) === body[dateField].slice(0, 10)) {
      body[dateField] = row[dateField];
      continue;
    }
    const checked = validateCollectionDate(body[dateField], { today, invalidReason: 'Date invalide.' });
    if (!checked.ok) return { status: 400, body: { error: checked.reason, code: 'INVALID_PAYMENT_DATE', field: dateField } };
    // Rule 66 — what is stored is the day that was judged, never the text sent with it.
    body[dateField] = checked.date;
  }
  // specs/sas/mid-stay-notes.md — re-dating a settled note obeys the same rule 9 (real day, not in the future,
  // not before today − 5 years); a date kept as stored is not re-judged.
  const adjust = body.adjustMidStayNote;
  if (adjust && adjust.paidDate) {
    let notes = [];
    try { notes = JSON.parse(row.midStaySettledNotes || '[]'); } catch { notes = []; }
    const note = (Array.isArray(notes) ? notes : []).find((n) => Number(n.id) === Number(adjust.id));
    if (!note || note.paidDate !== adjust.paidDate) {
      const checked = validateCollectionDate(adjust.paidDate, { today, invalidReason: 'Date invalide.' });
      if (!checked.ok) return { status: 400, body: { error: checked.reason, code: 'INVALID_PAYMENT_DATE', field: 'paidDate' } };
      adjust.paidDate = checked.date;
    }
  }
  // Rule 32 — a bucket with nothing to collect is never marked: a converted devis carried a 0 € acompte
  // and « Marquer acompte payé » ticked it, which the books then read as a payment.
  {
    const amountOf = {
      depositPaid: [row.depositAmount, row.depositPaid],
      balancePaid: [row.balanceAmount, row.balancePaid],
      complementPaid: [mergedComplementAmount(row), row.complementPaid],
      endOfStayComplementPaid: [row.endOfStayComplementAmount, row.endOfStayComplementPaid],
    };
    const cashOf = { complementPaid: 'complementPaidCash', endOfStayComplementPaid: 'endOfStayComplementPaidCash' };
    const marks = (field) => body[field] === true || body[field] === 1
      || (cashOf[field] && (body[cashOf[field]] === true || body[cashOf[field]] === 1));
    for (const [field, [amount, already]] of Object.entries(amountOf)) {
      if (marks(field) && Number(already || 0) !== 1 && !(round2(amount) > 0)) {
        return { status: 409, body: { error: 'Rien à percevoir sur cette échéance.', code: 'NOTHING_TO_COLLECT', field } };
      }
    }
  }
  // Rule 38 — a bucket already perceived is never marked again: a second tab, a replayed request or a
  // crafted one would re-date it (moving its accounting entry to another month) and rewrite its figures.
  const alreadyOf = {
    depositPaid: row.depositPaid, balancePaid: row.balancePaid, complementPaid: row.complementPaid,
    endOfStayComplementPaid: row.endOfStayComplementPaid, cautionReceived: row.cautionReceived, cautionReturned: row.cautionReturned,
  };
  const ALREADY_LABELS = {
    depositPaid: "L'acompte est déjà perçu.", balancePaid: 'Le solde est déjà perçu.',
    complementPaid: 'Le complément est déjà perçu.', endOfStayComplementPaid: 'Le complément de fin de séjour est déjà perçu.',
    cautionReceived: 'La caution est déjà reçue.', cautionReturned: 'La caution est déjà restituée.',
  };
  for (const [field, already] of Object.entries(alreadyOf)) {
    if ((body[field] === true || body[field] === 1) && Number(already || 0) === 1) {
      return { status: 409, body: { error: `${ALREADY_LABELS[field]} Relire la fiche.`, code: 'ALREADY_PAID', field } };
    }
  }
  // Rule 38 — the caisse-interne flag marks a complement too: sent on one already perceived with another day, it would
  // re-date it (moving its accounting entry to another month), so it meets the same refusal as the flag itself.
  // Sent with the day it already stores (or none) it is the move to the caisse interne, which stays allowed.
  for (const [flagField, dateField] of PAID_DATE_FIELDS) {
    const cashField = PAID_CASH_FIELDS[flagField];
    if (!cashField || !(body[cashField] === true || body[cashField] === 1) || Number(alreadyOf[flagField] || 0) !== 1) continue;
    if (body[dateField] !== undefined && body[dateField] !== null && body[dateField] !== ''
      && String(body[dateField]).slice(0, 10) !== String(row[dateField] || '').slice(0, 10)) {
      return { status: 409, body: { error: `${ALREADY_LABELS[flagField]} Relire la fiche.`, code: 'ALREADY_PAID', field: cashField } };
    }
  }
  // Rule 68 (D20) — the end-of-stay complement is collected after the check-out, by every path that marks it.
  {
    const refusal = endOfStayMarkRefusal(row, body, today);
    if (refusal) return refusal;
  }
  // Rule 34 — a payout is received with its transfer (and the commission it implies): the two figures
  // ride the mark, under its guards, so a past or locked fiche never needs a full save to record it.
  // Only on the reception itself (unpaid → paid) of a stay settled by a platform.
  const isPlatformStay = String(row.platform || 'direct').trim().toLowerCase() !== 'direct';
  for (const field of ['platformPayoutAmount', 'platformCommissionAmount']) {
    if (body[field] === undefined) continue;
    if (!(body.balancePaid === true || body.balancePaid === 1)) {
      return { status: 400, body: { error: 'Le virement se saisit avec la réception du versement.', code: 'PAYOUT_WITHOUT_MARK', field } };
    }
    if (!isPlatformStay) {
      return { status: 400, body: { error: 'Pas de virement de plateforme sur une réservation directe.', code: 'PAYOUT_NOT_PLATFORM', field } };
    }
    const n = Number(body[field]);
    if (body[field] === null || body[field] === '' || !Number.isFinite(n) || n < 0) {
      return { status: 400, body: { error: field === 'platformPayoutAmount' ? 'Virement reçu : montant requis.' : 'Commission invalide.', code: 'INVALID_AMOUNT', field } };
    }
    if (field === 'platformCommissionAmount') {
      const gross = grossOf(row, taxPaidOf({ platform: row.platform, box: row.platformTouristTaxAmount }));
      if (n > round2(gross) + 0.004) {
        return { status: 400, body: { error: `La commission dépasse le montant facturé (${formatEurosFr(gross)}).`, code: 'INVALID_AMOUNT', field } };
      }
    }
  }
  if (body.expectedAmountCents !== undefined && body.expectedAmountCents !== null) {
    const expected = Number(body.expectedAmountCents);
    if (!Number.isInteger(expected)) return { status: 400, body: { error: 'Montant attendu invalide.' } };
    const markedCount = ['depositPaid', 'balancePaid', 'complementPaid', 'endOfStayComplementPaid']
      .filter((f) => body[f] === true || body[f] === 1).length;
    if (markedCount > 1) {
      return { status: 400, body: { error: 'Un montant attendu ne vaut que pour une échéance à la fois.', code: 'AMBIGUOUS_EXPECTED_AMOUNT' } };
    }
    const storedOf = {
      depositPaid: row.depositAmount,
      balancePaid: row.balanceAmount,
      complementPaid: mergedComplementAmount(row),
      endOfStayComplementPaid: row.endOfStayComplementAmount,
    };
    const marked = Object.keys(storedOf).find((f) => body[f] === true || body[f] === 1);
    if (marked && Math.round(round2(storedOf[marked]) * 100) !== expected) {
      return { status: 409, body: { error: 'Le montant a changé entre-temps : relire la fiche.', code: 'AMOUNT_CHANGED' } };
    }
  }
  if (body.cautionReturned) {
    const receivedNow = body.cautionReceived === undefined ? Number(row.cautionReceived || 0) === 1 : Boolean(body.cautionReceived);
    if (!receivedNow) {
      return { status: 409, body: { error: 'La caution n\'a pas encore été reçue.', code: 'CAUTION_NOT_RECEIVED' } };
    }
    // Rule 12, reading of 2026-11-03 — a receipt sent without its date is stamped today below: the return is judged against that day.
    const receivedOn = body.cautionReceived
      ? (String(body.cautionReceivedDate || '').slice(0, 10) || String(today || '').slice(0, 10))
      : String(row.cautionReceivedDate || '').slice(0, 10);
    const returnedOn = String(body.cautionReturnedDate || today || '').slice(0, 10);
    if (receivedOn && returnedOn && returnedOn < receivedOn) {
      const [, m, d] = receivedOn.split('-');
      return { status: 400, body: { error: `Restitution avant la réception (${d}/${m}).`, code: 'INVALID_PAYMENT_DATE', field: 'cautionReturnedDate' } };
    }
  }
  return null;
}

// A response object that keeps what a handler answered, so a wrapper can act on it before replying.
function captureRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

// specs/payments/mixed-method-payments.md — every mark and undo of the PATCH goes through `updatePaymentCore`; a
// settlement never outlives the payment it described (`sync` drops it once its target is no longer paid).
// A mark can settle, defer or adjust what an open « Régler ma note » link was minted for: every successful write
// publishes `reservation.updated`, as `pendingController.settle` does (specs/sas/arrival-sas-rework.md rule 40).
function updatePayment(req, res) {
  const capture = captureRes();
  updatePaymentWrite(req, capture);
  if (capture.statusCode < 400) emitPluginEvent('reservation.updated', { reservationId: Number(req.params.id) });
  return res.status(capture.statusCode).json(capture.body);
}

function updatePaymentWrite(req, res) {
  if (req.body && req.body.tenders !== undefined) return updatePaymentSplit(req, res);
  // A note paid with several methods is corrected through its settlement: an edit in place (total, means, date)
  // would leave its lines describing another payment.
  const adjust = req.body && req.body.adjustMidStayNote;
  if (adjust && adjust.id != null
    && paymentSettlementsModel.listForTarget(Number(req.params.id), 'midStayNote', adjust.id).length > 0) {
    return res.status(409).json({ error: 'Ce paiement est réparti sur plusieurs moyens : modifiez-le plutôt.' });
  }
  const capture = captureRes();
  updatePaymentCore(req, capture);
  if (capture.statusCode < 400) paymentSettlementsModel.sync(Number(req.params.id));
  return res.status(capture.statusCode).json(capture.body);
}

const SPLIT_BUCKETS = ['deposit', 'balance', 'complement', 'endOfStayComplement'];
// The buckets a split mark of `bucket` pays: a complement mark carries the end of stay when it is merged with it.
const splitBucketsOf = (row, bucket) => (bucket === 'complement' && markCarriesEndOfStay(row) ? ['complement', 'endOfStayComplement'] : [bucket]);

/**
 * specs/payments/mixed-method-payments.md rules 1-14 — the same PATCH with tender lines: the lines are validated first,
 * the ordinary mark runs with all its guards (its caisse-interne flag set by rule 11), then the settlement is
 * recorded on what that mark just paid. A note settled for another total than announced is taken back.
 */
function updatePaymentSplit(req, res) {
  if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'Accès refusé.' });
  const id = Number(req.params.id);
  const { tenders, shortfall, ...rest } = req.body;
  const row = model.getRow(id);
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  const note = rest.settleMidStayNote || null;
  const flagged = SPLIT_BUCKETS.filter((b) => rest[`${b}Paid`] === true || rest[`${b}Paid`] === 1);
  if ((note ? 1 : 0) + flagged.length !== 1) {
    return res.status(400).json({ error: 'Un seul paiement à la fois.', field: 'tenders' });
  }
  // Rule 2 — a platform's money never changed hands at the desk.
  if (rest.platformPayoutAmount != null || rest.platformCommissionAmount != null
    || (['deposit', 'balance'].includes(flagged[0]) && !isDirectChannel(row.platform))) {
    return res.status(400).json({ error: 'Un versement de plateforme ne se répartit pas.', field: 'tenders' });
  }
  const prepared = paymentSettlementService.prepare({
    tenders, dueCents: rest.expectedAmountCents, shortfall,
    reservationId: id, target: note ? { kind: 'midStayNote', buckets: [] } : { kind: 'bucket', buckets: splitBucketsOf(row, flagged[0]) },
  });
  if (!prepared.ok) return res.status(prepared.status || 400).json({ error: prepared.error, field: prepared.field, ...(prepared.code ? { code: prepared.code } : {}) });
  const body = { ...rest };
  if (note) body.settleMidStayNote = { ...note, cash: prepared.allInternal };
  else if (flagged[0] === 'complement') body.complementPaidCash = prepared.allInternal;
  else if (flagged[0] === 'endOfStayComplement') body.endOfStayComplementPaidCash = prepared.allInternal;
  // A note's total is the server's: it is checked on the note just written, not on the mark.
  if (note) delete body.expectedAmountCents;

  const before = model.getRow(id);
  const capture = captureRes();
  updatePaymentCore({ ...req, body }, capture);
  if (capture.statusCode >= 400) return res.status(capture.statusCode).json(capture.body);
  const after = model.getRow(id);

  let target;
  if (note) {
    const known = new Set(parseMidStayNotes(before.midStaySettledNotes).map((n) => String(n.id)));
    const written = parseMidStayNotes(after.midStaySettledNotes).find((n) => !known.has(String(n.id)));
    if (!written) return res.status(409).json({ error: 'Rien n\'a été encaissé.' });
    const totalCents = Math.round((Number(written.total) || 0) * 100);
    if (totalCents !== prepared.dueCents) {
      model.cancelMidStayNote(id, written.id);
      paymentSettlementsModel.sync(id);
      return res.status(409).json({ error: 'Le montant de la note a changé. Rechargez la fiche.', code: 'AMOUNT_CHANGED' });
    }
    target = { kind: 'midStayNote', key: written.id, date: written.paidDate, parts: [{ kind: 'note', key: written.id, amountCents: totalCents }] };
  } else {
    target = { kind: 'bucket', key: flagged[0], date: after[`${flagged[0]}PaidDate`], parts: paymentSettlementService.flippedParts(before, after) };
  }
  // Rule 11 — the acompte and the solde have no caisse-interne field on the PATCH: the service sets it.
  const recorded = paymentSettlementService.record({
    reservationId: id, targetKind: target.kind, targetKey: target.key, paidDate: target.date || getTodayIsoDate(), prepared, parts: target.parts,
  });
  if (!recorded.ok) {
    if (note) model.cancelMidStayNote(id, target.key);
    else updatePaymentCore({ ...req, body: { [`${flagged[0]}Paid`]: false } }, captureRes());
    paymentSettlementsModel.sync(id);
    return res.status(recorded.status).json({ error: recorded.error });
  }
  return res.status(capture.statusCode).json(capture.body);
}

function updatePaymentCore(req, res) {
  // specs/sas/reception-role-checkin-only.md §3.5 rule 10 — a reception-only user may flip ONLY the
  // check-in/out status flags through this endpoint; every financial field in the same payload is
  // dropped before any processing (fail-closed field guard).
  if (isReceptionOnly(req.user)) {
    req.body = toReceptionPaymentPatch(req.body);
    const statusLock = receptionStatusLock(Number(req.params.id), req.body);
    if (statusLock) return res.status(403).json({ error: 'STATUS_LOCKED', reason: statusLock });
  }
  const financeError = validateFinanceInputs({
    depositAmount: { value: req.body.depositAmount, kind: 'money' },
    balanceAmount: { value: req.body.balanceAmount, kind: 'money' },
    cautionAmount: { value: req.body.cautionAmount, kind: 'money' },
  }, model.getRow(Number(req.params.id)));
  if (financeError) return res.status(400).json(financeErrorBody(financeError));
  const existing = model.getBasic(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'Réservation non trouvée' });
  const cancelledPayment = readOnlyRefusal(db, Number(req.params.id));
  if (cancelledPayment && !cautionReturnOnCancelled(model.getRow(Number(req.params.id)), req.body)) {
    return res.status(cancelledPayment.status).json(cancelledPayment.body);
  }

  // specs/payments/reservation-payment-ledger.md rules 9, 11, 12 — the guards of a mark, all checked BEFORE
  // anything is written, so a refusal leaves the whole PATCH without effect.
  const markRefusal = paymentMarkRefusal(model.getRow(Number(req.params.id)) || {}, req.body, getTodayIsoDate());
  if (markRefusal) return res.status(markRefusal.status).json(markRefusal.body);
  // specs/payments/reservation-refunds.md rule 52 — a mark taken back never leaves book refunds above what stays collected.
  {
    const stored = model.getRow(Number(req.params.id)) || {};
    const changes = paymentPatchChanges(stored, req.body, getTodayIsoDate());
    const refusal = untickRefusal(stored, changes, refundsModel.listByReservation(Number(req.params.id)));
    if (refusal) return res.status(refusal.status).json(refusal.body);
    // specs/payments/mixed-method-payments.md rule 43 — nor a split payment matched at the bank.
    const reconciled = paymentSettlementService.takeBackReconciledRefusal(stored, changes);
    if (reconciled) return res.status(reconciled.status).json(reconciled.body);
  }

  // specs/sas/mid-stay-notes.md — settle / cancel a « note en séjour ». Runs FIRST: both actions are
  // transactional and self-contained, and a rejection must leave the whole PATCH without effect.
  const noteError = applyMidStayNoteActions(Number(req.params.id), req.body);
  if (noteError) return res.status(noteError.status).json(noteError.body);

  const markedBefore = model.getRow(Number(req.params.id));
  // The trace of the marks already committed: written on every exit, so a later bucket refused (409) does not leave an earlier one untraced.
  let marksTraced = false;
  const traceMarks = () => {
    if (marksTraced) return;
    marksTraced = true;
    const entries = paymentMarkEntries(markedBefore, model.getRow(Number(req.params.id)));
    if (entries.length > 0) model.addHistoryEntry(Number(req.params.id), 'update', entries);
  };
  const captureWarnings = [];
  const commissionNotices = [];
  const { depositPaid, depositPaidDate, balancePaid, balancePaidDate,
    complementPaid, complementPaidDate, complementPaidCash,
    complementDeferredToCheckout,
    endOfStayComplementPaid, endOfStayComplementPaidDate, endOfStayComplementPaidCash,
    cautionReceived, cautionReceivedDate, cautionReturned, cautionReturnedDate,
    checkInReady, checkInDone, checkOutDone } = req.body;
  const id = req.params.id;

  // Contribs capture (spec force-item-to-complement.md): on `*Paid` 0→1 flips we freeze the
  // per-bucket attribution across every child line + accommodation/tax portion, inside a single
  // transaction so capture + payment update commit or roll back together. The conservation
  // invariant is asserted inside `captureContribsOnFlip` → throw aborts the txn.
  if (depositPaid !== undefined) {
    const beforeRow = model.getRow(Number(id));
    const wasDepositPaid = Number(beforeRow?.depositPaid || 0) === 1;
    const willBeDepositPaid = Boolean(depositPaid);
    const date = willBeDepositPaid ? (depositPaidDate || localTodayIso()) : null;
    try {
      if (!wasDepositPaid && willBeDepositPaid) {
        // specs/plugins/plugins-phase-3a-online-payment.md rule 1 — the same write an online payment makes.
        // specs/payments/reservation-payment-ledger.md rule 37 — the money was received: a stay whose stored
        // amounts no longer match today's engine (priced under an earlier rule) keeps the payment, its
        // per-line split falls back to the stored amounts, and the operator is told.
        const recorded = recordStayPayment(stayPaymentDeps(), { reservationId: Number(id), bucket: 'deposit', paidDate: date, keepPaymentOnCaptureFailure: true, origin: 'fiche' });
        if (recorded && recorded.captureFailed && recorded.captureFailed.length) captureWarnings.push('deposit');
      } else db.transaction(() => {
        if (wasDepositPaid && !willBeDepositPaid) {
          clearContribsOnUnflip({ db, reservationId: Number(id), bucket: 'deposit' });
          // specs/payments/reservation-payment-ledger.md rule 35 — the acompte keeps the amount it was received
          // at, so undoing then redoing lands on the same amount instead of a re-priced one.
          model.updatePaymentField(
            "UPDATE reservations SET depositAmountOverride = depositAmount, updatedAt = datetime('now') WHERE id = ? AND depositAmount > 0",
            id,
          );
        }
        model.updatePaymentField(
          "UPDATE reservations SET depositPaid = ?, depositPaidDate = ?, updatedAt = datetime('now') WHERE id = ?",
          willBeDepositPaid ? 1 : 0, date, id,
        );
        // specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 15 — the fiche just took the bucket
        // over: the arrival SAS's ownership marker and its caisse-interne flag go with the flip.
        if (wasDepositPaid !== willBeDepositPaid) model.releaseStayBucket(Number(id), 'deposit');
      })();
    } catch (err) {
      traceMarks();
      return res.status(409).json({ error: `Capture des contributions impossible : ${err.message}`, code: 'CONTRIB_CAPTURE_FAILED' });
    }
  }
  // Rule 34 — the transfer and the commission of a payout, written with its reception.
  if (balancePaid && (req.body.platformPayoutAmount !== undefined || req.body.platformCommissionAmount !== undefined)) {
    const before = model.getRow(Number(id)) || {};
    const changes = [];
    for (const [field, label] of [['platformPayoutAmount', 'Virement reçu'], ['platformCommissionAmount', 'Commission solde']]) {
      if (req.body[field] === undefined) continue;
      const next = round2(req.body[field]);
      if (before[field] != null && round2(before[field]) === next) continue;
      model.updatePaymentField(`UPDATE reservations SET ${field} = ?, updatedAt = datetime('now') WHERE id = ?`, next, id);
      changes.push({ field, label, from: before[field] == null ? 'vide' : formatEurosFr(before[field]), to: formatEurosFr(next) });
    }
    if (changes.length > 0) model.addHistoryEntry(Number(id), 'update', changes);
    // A commission far above the platform's rate is told, never refused (loop r1 prod-data-2: a payout typed without its thousands).
    if (req.body.platformCommissionAmount !== undefined) {
      const stayRow = model.getRow(Number(id)) || {};
      const platformRow = platformsModel.findForStay(stayRow.platform);
      const odd = platformCommissionOdd({
        commission: Number(stayRow.platformCommissionAmount || 0) + Number(stayRow.acompteCommissionAmount || 0),
        gross: stayRow.platformGrossAmount || stayRow.finalPrice,
        platformLabel: platformRow ? platformRow.name : stayRow.platform,
        configuredPercent: platformRow ? platformRow.commissionPercent : null,
      });
      if (odd) commissionNotices.push(odd.text);
    }
  }
  if (balancePaid !== undefined) {
    const beforeRow = model.getRow(Number(id));
    const wasBalancePaid = Number(beforeRow?.balancePaid || 0) === 1;
    const willBeBalancePaid = Boolean(balancePaid);
    const date = willBeBalancePaid ? (balancePaidDate || localTodayIso()) : null;
    try {
      if (!wasBalancePaid && willBeBalancePaid) {
        // specs/payments/reservation-payment-ledger.md rule 37 — the money was received: a stay whose stored
        // amounts no longer match today's engine (priced under an earlier rule) keeps the payment, its
        // per-line split falls back to the stored amounts, and the operator is told.
        const recorded = recordStayPayment(stayPaymentDeps(), { reservationId: Number(id), bucket: 'balance', paidDate: date, keepPaymentOnCaptureFailure: true, origin: 'fiche' });
        if (recorded && recorded.captureFailed && recorded.captureFailed.length) captureWarnings.push('balance');
      } else db.transaction(() => {
        if (wasBalancePaid && !willBeBalancePaid) {
          clearContribsOnUnflip({ db, reservationId: Number(id), bucket: 'balance' });
        }
        model.updatePaymentField(
          "UPDATE reservations SET balancePaid = ?, balancePaidDate = ?, updatedAt = datetime('now') WHERE id = ?",
          willBeBalancePaid ? 1 : 0, date, id,
        );
        if (wasBalancePaid !== willBeBalancePaid) model.releaseStayBucket(Number(id), 'balance');
      })();
    } catch (err) {
      traceMarks();
      return res.status(409).json({ error: `Capture des contributions impossible : ${err.message}`, code: 'CONTRIB_CAPTURE_FAILED' });
    }
  }
  // specs/sas/defer-arrival-complement-to-checkout.md §3.3 rules 12-14 — « Percevoir en fin de séjour »
  // from the fiche. It writes the SAME column the arrival SAS recap writes: one marker, two entry
  // points, the last gesture wins. Traced in the history (rule 19): it is a money decision.
  if (complementDeferredToCheckout !== undefined) {
    const beforeDefer = model.getRow(Number(id));
    const was = Number(beforeDefer?.complementDeferredToCheckout || 0) === 1;
    const next = Boolean(complementDeferredToCheckout);
    if (was !== next) {
      const label = (v) => (v ? 'Perçu en fin de séjour' : 'Perçu à l\'arrivée');
      model.setComplementDeferredToCheckout(Number(id), next);
      model.addHistoryEntry(Number(id), 'update', [
        { field: 'complementDeferredToCheckout', label: 'Complément d\'arrivée', from: label(was), to: label(next) },
      ]);
    }
  }
  if (complementPaid !== undefined || complementPaidCash !== undefined) {
    // Arrival complement: normal (compta) paid OR « payé en liquide » (cash, off the books — spec
    // cash-complement-and-endofstay-finance.md §3.2). See resolveComplementPayment for the rules.
    const before = model.getRow(Number(id));
    const today = localTodayIso();
    const { paid, cash, date } = resolveComplementPayment({
      paidInput: complementPaid, cashInput: complementPaidCash, dateInput: complementPaidDate,
      prevPaid: before?.complementPaid, prevCash: before?.complementPaidCash, prevDate: before?.complementPaidDate,
      today,
    });
    model.updatePaymentField(
      "UPDATE reservations SET complementPaid = ?, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?",
      paid, date, cash, id,
    );
    // specs/payments/single-payment-at-check-in.md §3.2 rules 8-9 — a complement FLIPPED from the fiche stops
    // being the SAS's: its ownership marker goes, and so does any single payment that named it. Only
    // on a real change, so saving the fiche for an unrelated reason never dissolves a group.
    if (Number(before?.complementPaid || 0) !== Number(paid || 0)) model.releaseComplementBucket(Number(id));
    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 3 (élargi le 2026-08-22) —
    // encaisser le complément d'arrivée le CLÔT : on fige ici l'état des extras, pour que tout ce qui
    // sera vendu ensuite parte au complément de fin de séjour au lieu de se perdre entre les
    // échéances. Idempotent : une base déjà posée n'est jamais réécrite.
    if (paid) model.captureArrivalExtrasBaseline(Number(id));
    if (paid && Number(before?.complementPaid || 0) !== 1) stampComplementPaidSplit(db, Number(id));
    // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 8 — when the complement was deferred to
    // check-out, the fiche shows ONE card for ONE collection: marking it paid (or « caisse interne »)
    // settles BOTH buckets with the same date, and un-marking (or switching the caisse of) a card settled
    // together carries both. The amounts stay separate in the DB — only the payment marking is shared.
    // Rule 22 (audit R28-C-M1, verification V1): never an end of stay collected apart, so a mark never
    // re-dates, nor an un-tick clears, an end of stay collected on its own.
    if (markCarriesEndOfStay(before)
      && endOfStayComplementPaid === undefined && endOfStayComplementPaidCash === undefined) {
      model.updatePaymentField(
        "UPDATE reservations SET endOfStayComplementPaid = ?, endOfStayComplementPaidDate = ?, endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?",
        paid, date, cash, id,
      );
      // Rule 26 (audit R29-M-L1) — the end of stay flipped by the merged card is released as the explicit path below releases it.
      if (Number(before?.endOfStayComplementPaid || 0) !== Number(paid || 0)) {
        model.releaseEndOfStayBucket(Number(id));
        model.clearEndOfStayDepartureMarker(Number(id));
      }
    }
  }
  if (endOfStayComplementPaid !== undefined || endOfStayComplementPaidCash !== undefined) {
    // End-of-stay complement (departure SAS): same paid / cash model as the arrival complement (§3.1).
    const before = model.getRow(Number(id));
    const today = localTodayIso();
    const { paid, cash, date } = resolveComplementPayment({
      paidInput: endOfStayComplementPaid, cashInput: endOfStayComplementPaidCash, dateInput: endOfStayComplementPaidDate,
      prevPaid: before?.endOfStayComplementPaid, prevCash: before?.endOfStayComplementPaidCash, prevDate: before?.endOfStayComplementPaidDate,
      today,
    });
    model.updatePaymentField(
      "UPDATE reservations SET endOfStayComplementPaid = ?, endOfStayComplementPaidDate = ?, endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?",
      paid, date, cash, id,
    );
    // specs/payments/single-payment-from-the-fiche.md rule 2bis — flipped from the fiche, it leaves any single
    // payment that named it: the group must never claim a collection that is no longer true.
    if (Number(before?.endOfStayComplementPaid || 0) !== Number(paid || 0)) {
      model.releaseEndOfStayBucket(Number(id));
      // …et ce n'est plus le SAS départ qui possède cet encaissement, quel que soit le sens du
      // basculement (specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis).
      model.clearEndOfStayDepartureMarker(Number(id));
    }
  }
  if (cautionReceived !== undefined) {
    const date = cautionReceivedDate || (cautionReceived ? localTodayIso() : null);
    if (cautionReceived) {
      // specs/payments/caution-live-from-property.md §3 rule 2 — freeze the live property caution on receipt.
      // Multi-property-stays rule 19 — a composed stay freezes the sum of its properties' cautions.
      const composedCaution = cautionDefaultOf(db, id);
      model.updatePaymentField('UPDATE reservations SET cautionReceived = 1, cautionReceivedDate = ?, cautionAmount = COALESCE(?, (SELECT defaultCautionAmount FROM properties WHERE id = reservations.propertyId)), cautionWaived = 0, updatedAt = datetime(\'now\') WHERE id = ?', date, composedCaution, id);
    } else {
      // specs/payments/reservation-payment-ledger.md rule 14 — undoing the receipt undoes the return too: a
      // caution never received cannot have been given back.
      model.updatePaymentField('UPDATE reservations SET cautionReceived = 0, cautionReceivedDate = NULL, cautionReturned = 0, cautionReturnedDate = NULL, updatedAt = datetime(\'now\') WHERE id = ?', id);
    }
  }
  if (cautionReturned !== undefined) {
    // Rule 66 — a return date is written only with the return itself (rule 14: never returned, never dated).
    const date = cautionReturned ? (cautionReturnedDate || localTodayIso()) : null;
    model.updatePaymentField('UPDATE reservations SET cautionReturned = ?, cautionReturnedDate = ?, updatedAt = datetime(\'now\') WHERE id = ?', cautionReturned ? 1 : 0, date, id);
  }
  if (checkInReady !== undefined) {
    model.updatePaymentField('UPDATE reservations SET checkInReady = ?, updatedAt = datetime(\'now\') WHERE id = ?', checkInReady ? 1 : 0, id);
  }
  if (checkInDone !== undefined) {
    // specs/pricing/pricing-components.md rule 103 — unticking undoes the false start the tick made (its baseline, the lines it carved out).
    if (checkInDone) model.updatePaymentField('UPDATE reservations SET checkInDone = ?, updatedAt = datetime(\'now\') WHERE id = ?', 1, id);
    else require('../../pricing/utils/extraSale').unmarkArrival(Number(id));
  }
  if (checkOutDone !== undefined) {
    model.updatePaymentField('UPDATE reservations SET checkOutDone = ?, updatedAt = datetime(\'now\') WHERE id = ?', checkOutDone ? 1 : 0, id);
  }
  // specs/plugins/plugins-phase-3a-online-payment.md rule 23 — a bucket settled by hand retires its open link
  // at once; the next poll deactivates it at the provider after checking it was not paid meanwhile.
  if (depositPaid || balancePaid || complementPaid) {
    try { require('../../payments/models/paymentLinksModel').retireSettled(); } catch { /* no link table: nothing to retire */ }
  }
  // A mark taken or undone leaves its trace: who received what, and when (reservation-payment-ledger rule 23 reading of 2026-11-28).
  traceMarks();
  const warning = [
    captureWarnings.length ? 'Encaissement enregistré. Ses montants diffèrent du calcul actuel du séjour : la répartition comptable reprend les montants enregistrés.' : null,
    ...commissionNotices,
  ].filter(Boolean).join(' ');
  res.json(warning ? { ok: true, warning } : { ok: true });
}

const NOT_DELETABLE = {
  devis: 'Un devis se supprime depuis la page Devis.',
  cancelled: 'Cette réservation est annulée : elle reste dans l’historique et la comptabilité.',
  superseded: 'Ce doublon écarté reste dans l’historique : le rétablir ou le laisser.',
};

async function remove(req, res) {
  const existing = model.getForArchiveCheck(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'Réservation non trouvée' });
  const today = localTodayIso();
  // Same per-reservation unlock as `update` (rule 17a): an admin who unlocked the fiche may delete a
  // stay that has ended.
  if (existing.endDate < today && !pastUnlockRequested(req)) {
    return res.status(403).json({ error: 'Cette réservation est archivée (terminée) et ne peut plus être modifiée.' });
  }
  if (existing.kind !== 'reservation') {
    return res.status(409).json({ error: NOT_DELETABLE[existing.kind] || NOT_DELETABLE.cancelled, code: 'RESERVATION_NOT_DELETABLE' });
  }
  const blocker = model.deletionBlocker(existing.id);
  if (blocker) return res.status(409).json({ error: blocker, code: 'RESERVATION_CARRIES_MONEY' });
  try {
    await deactivateOpenLinksBeforeDelete(model.rowIdsToDelete(existing.id), { paymentLinksModel: paymentLinksStore });
  } catch (err) {
    return res.status((err && err.httpStatus) || 500).json({ error: (err && err.message) || 'Suppression impossible.', code: (err && err.error) || 'DELETE_FAILED' });
  }
  const outcome = model.removeGuarded(existing.id);
  if (outcome.kind) return res.status(409).json({ error: NOT_DELETABLE[outcome.kind] || NOT_DELETABLE.cancelled, code: 'RESERVATION_NOT_DELETABLE' });
  if (outcome.blocker) return res.status(409).json({ error: outcome.blocker, code: 'RESERVATION_CARRIES_MONEY' });
  if (outcome.gone) return res.status(404).json({ error: 'Réservation non trouvée' });
  res.json({ ok: true });
  emitPluginEvent('reservation.deleted', { reservationId: Number(req.params.id) });
}

// POST /api/reservations/:id/restore — « Rétablir » on a duplicate set aside (specs/planning/calendar-property-parity.md
// rules 22, 24, 31). The dates and the stock must still be free: another stay may have been booked on them since.
function restoreSuperseded(req, res) {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT id, kind, propertyId, startDate, endDate, babyBeds, checkInTime, checkOutTime, blocksPreviousNight, blocksNextNight, supersededReason, supersededByReservationId FROM reservations WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  if (row.kind !== 'superseded') return res.status(400).json({ error: "Cette réservation n'est pas un doublon écarté." });
  // Rule 13 — a restore enters no date: its stored ones are never held to the horizon.
  const datesRefusal = stayDatesRefusal(row.startDate, row.endDate, { stored: row });
  if (datesRefusal) return res.status(400).json(stayDatesRefusalBody(datesRefusal));
  // Calendar-property-parity rule 32: a copy the operator set aside comes back even though its keeper still sits on its nights — the pair is
  // then a date conflict again (both flagged), so a wrong pick is undone from the fiche. Any other stay on those nights still refuses.
  const backToItsKeeper = row.supersededReason === OPERATOR_REASON && soleOverlapIs(db, row, row.supersededByReservationId);
  const taken = model.validateAvailability(
    row.propertyId, row.startDate, row.endDate, row.checkInTime, row.checkOutTime, id,
    { blocksPreviousNight: row.blocksPreviousNight, blocksNextNight: row.blocksNextNight },
    { allowPastDates: true, alsoExcludeId: backToItsKeeper ? row.supersededByReservationId : null },
  );
  if (taken) return res.status(409).json({ error: 'Ces dates sont déjà prises.' });
  // Domain-privatization rule 29 — a composed stay comes back holding every property of its composition, not only the lead one.
  const privatizationTaken = staySeams.storedConflictOf(row, { alsoExcludeId: backToItsKeeper ? row.supersededByReservationId : null });
  if (privatizationTaken) return res.status(409).json({ error: privatizationTaken.error, code: privatizationTaken.code, details: privatizationTaken.details });
  // Rule 31 — set aside it held no stock, so coming back takes some.
  const noStock = model.heldStockRefusal(row);
  if (noStock) return res.status(409).json({ error: noStock, code: 'STOCK_UNAVAILABLE' });
  // Rule 31 — the copy's placed bath sessions held no slot either: a slot another stay or booking took since refuses the comeback.
  const storedLines = db.prepare("SELECT resourceId, sessions FROM reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL AND TRIM(sessions) != ''").all(id)
    .map((l) => ({ resourceId: l.resourceId, sessions: (() => { try { return JSON.parse(l.sessions); } catch { return []; } })() }));
  if (!refuseSessionConflict(res, storedLines, id, { judgeStored: true, alsoExcludeId: backToItsKeeper ? row.supersededByReservationId : null })) return;
  db.transaction(() => {
    model.restoreSuperseded(id);
    withdrawForStay(db, id);
    if (backToItsKeeper) flagConflictPair(db, id, row.supersededByReservationId);
    model.addHistoryEntry(id, 'unsuperseded', [
      { field: 'kind', label: 'Statut', fromText: 'Doublon écarté', toText: 'Réservation' },
      { field: 'actor', label: 'Auteur', fromText: null, toText: (req.user && (req.user.email || req.user.name)) || 'administrateur' },
    ]);
  })();
  res.json(model.getByIdWithDetails(id));
  emitPluginEvent('reservation.updated', { reservationId: id });
}

// POST /api/reservations/:id/set-aside — « Écarter comme doublon » (loop r1 prod-data-2): the stay becomes the copy of the one other stay on its nights.
function setAsideAsDuplicate(req, res) {
  const outcome = setAsideOne(db, Number(req.params.id), { actor: (req.user && (req.user.email || req.user.name)) || 'administrateur' });
  if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
  res.json(model.getByIdWithDetails(Number(req.params.id)));
  emitPluginEvent('reservation.cancelled', { reservationId: Number(req.params.id) });
}

module.exports = {
  suggestBeds, platformCommission, previewMidStayNote, list, search, occupiedDates, getById, getHistory, calculatePrice,
  create, update, performUpdate, updatePayment, settleArrivalPayment, remove, restoreSuperseded, setAsideAsDuplicate,
};

// Test surface: the guard of a payment mark, exercised without an HTTP round-trip.
module.exports.__test = { refuseSessionConflict, refuseLockedSessionMove, paymentMarkRefusal, staleFicheRefusal, complementLeftOf, paymentPatchChanges, ledgerAmountRefusal };
module.exports.storedOverpayment = storedOverpayment;
