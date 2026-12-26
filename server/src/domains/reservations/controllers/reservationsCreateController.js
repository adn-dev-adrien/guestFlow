/**
 * The creation endpoint: createStay and create.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const db = require('../../../database');
const sessionEquipment = require('../utils/sessionEquipment');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const { lineInputRefusal } = require('../../catalogue/utils/lineInputBounds');
const { stayShapeRefusal } = require('../utils/stayInputShape');
const { scheduleQuoteInputs, resolvePlatformTakesDeposit, resolvePlatformPayoutDueDays } = require('../utils/reservationQuoteContext');
const { resolvePlatformPaidGuests, resolvePlatformPaidAdults } = require('../../../shared/platformPaidGuests');
const { validateStayFinance, financeErrorBody } = require('../../pricing/utils/financeValidation');
const { stayDiscountOf, stayDiscountRefusal } = require('../../pricing/utils/stayDiscountInput');
const { stayDatesRefusal, stayDatesRefusalBody, stayItemDatesRefusal } = require('../../../shared/stayDates');
const { withdrawForStay } = require('../utils/datesTaken');
const { getNightBlocksFromTimes } = require('../utils/occupancy');
const { settleStatementOptions, hasStatementOptions } = require('../utils/platformStatementOptions');
const { judgeStayRules, stayMovement } = require('../utils/stayRuleJudgement');
const { typedCountsErrorPayload } = require('../utils/typedCounts');
const { emit: emitPluginEvent } = require('../../settings/ports/pluginHost');
const reservationsModel = require('../models/reservationsModel');
const quotePostProcessors = require('../../catalogue/utils/quotePostProcessors');
const insuranceOffer = require('../utils/insuranceOffer');
const staySeams = require('../utils/staySeams');
const propertyOptionDefaultsModel = require('../../catalogue/models/propertyOptionDefaultsModel');
const { fixedDiscountEuros } = require('../../pricing/utils/pricing/discounts');
const { createResultRecorder } = require('../utils/resultRecorder');
const { saveWithDraftClient } = require('../../clients/utils/draftClient');
const model = reservationsModel;
const { CLIENT_REQUIRED, CreationRefused, acompteOffRefusal, alertsForQuote, availabilityRefusalBody, changeoverErrorPayload, checkBabyBeds, checkCapacity, compositionRefusalBody, gateInsurance, hasBedLinenOption, insertResourceLines, maxNightsErrorPayload, normalisePlatform, pastUnlockRequested, refuseMisplacedSession, refuseSessionConflict, reservationNumberOverrideError, unknownClient } = require('./reservationsSupport');
const { numberRepeatedCustomLabels } = require('./reservationsMidStayWindow');

function createStay(req, res, { silent = false } = {}) {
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
  // Plugins react after the response and can never fail it (specs/plugins/plugins-phase-1-sdk.md rule 9). `silent`: the caller emits once its own transaction has committed.
  if (!silent) emitPluginEvent('reservation.created', { reservationId });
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


const DRY_RUN = Symbol('create-dry-run');
/**
 * The fiche's creation called from the server (specs/guest-app/guest-app-party-and-beds.md rule 36): `dryRun` plays it inside a transaction rolled back and answers
 * `{ status, body, stay }` with the stay it would have stored; otherwise it is written and `emit()` sends `reservation.created` (to call once the caller's transaction committed).
 */
function performCreate(body, { dryRun = false } = {}) {
  const recorder = createResultRecorder();
  const req = { body: structuredClone(body), user: { role: 'admin' }, query: {}, headers: {} };
  let stay = null;
  const run = () => {
    createStay(req, recorder, { silent: true });
    const result = recorder.result();
    if (result.status === 200) stay = model.getByIdWithDetails(result.body.id);
  };
  if (!dryRun) {
    db.transaction(run)();
  } else {
    try {
      db.transaction(() => { run(); throw DRY_RUN; })();
    } catch (err) {
      if (err !== DRY_RUN) throw err;
    }
  }
  const result = recorder.result();
  return { ...result, stay, emit: () => emitPluginEvent('reservation.created', { reservationId: result.body.id }) };
}

module.exports = { create, performCreate };
