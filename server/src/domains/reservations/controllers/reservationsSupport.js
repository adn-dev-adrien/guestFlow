/**
 * Shared guards, refusal payloads and small helpers of the reservations controllers (capacity, sessions, insurance gate, ledger facts…).
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const financePort = require('../ports/finance');
const { isDatedCheque } = require('../utils/chequeWording');
const paymentsPort = require('../ports/payments');
const db = require('../../../database');
const { cautionDefaultOf } = require('../../catalogue/utils/stayComposers');
const { positiveId } = require('../../../shared/bodyText');
const { cotsRefusal, resourceRefusal } = require('../../catalogue/utils/stockPeak');
const { isCheckoutDone } = require('../utils/endOfStayCheckout');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { checkGuestCapacity } = require('../utils/capacity');
const { partyOf, nightsOf, typedCountAlerts } = require('../utils/typedCounts');
const { storedMidStayLines } = require('../../pricing/utils/midStayExtras');
const reservationsModel = require('../models/reservationsModel');
const vatRegimeModel = require('../../settings/ports/vatRegime');
const insuranceOffer = require('../utils/insuranceOffer');
const resourceOffer = require('../../catalogue/utils/resourceOffer');
const reservationsControllerModel = require('../models/reservationsControllerModel');
const { firstSessionConflict, conflictError: sessionConflictError, sessionKey } = require('../../catalogue/utils/resourceSessionConflicts');
const sessionPlacement = require('../utils/sessionPlacement');
const sessionMoveLock = require('../utils/sessionMoveLock');
const resourceOtherUsesModel = require('../../catalogue/models/resourceOtherUsesModel');
const { userHasRole, ADMIN } = require('../../settings/constants/roles');
const stayClockModel = require('../models/stayClockModel');
const { renamedCustomLineFacts, withoutRemovedLineFacts } = require('../utils/storedCustomLines');
const { buildLedger } = require('../utils/reservationLedger');
const decorateLedger = (...args) => paymentsPort.decorateLedger(...args);
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { buildStoredSummary } = require('../utils/storedSummary');
const { touristTaxFigureOfStoredReservation } = require('../utils/storedReservationQuote');
const { parseNotes: parseMidStayNotes } = require('../../pricing/utils/midStayExtras');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { isGeneralDepositOff } = require('../../settings/utils/directPaymentPolicy');
const stayRepository = require('../ports/stayRepository').create(db);
const model = reservationsModel;

// cheque-planned-bank-date rule 9 — the day the bank credited a dated cheque, read from the reconciliation, never stored on the payment.
const withBankDays = (settlements) => (settlements.some((x) => (x.tenders || []).some(isDatedCheque)) ? financePort.withChequeBankDays(db, settlements) : settlements);

// specs/plugins/plugins-phase-3b-neat.md rule 5 — while no plugin offers the cancellation insurance, a booking
// keeps the line it carries exactly as stored and cannot gain one. Applies the gate to the engine
// input; answers 422 and returns false when the payload adds the insurance.
function gateInsurance(res, engineInput, bookingId) {
  const gate = insuranceOffer.gateSelection({
    db, bookingId, selectedOptions: engineInput.selectedOptions, lockedOptionLines: engineInput.lockedOptionLines, platform: engineInput.platform,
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
const TAX_IN_COMPLEMENT_LOCKED_MESSAGE = 'Taxe déjà encaissée : décocher le paiement d’abord.';
// specs/payments/reservation-payment-ledger.md §3.1 — the payments ledger of a fiche, built by the server from
// the stored row (paid states, dates, caution, single payment) and, while the fiche is edited, the live
// quote (the unpaid amounts, rule 7). `live` carries the form values the quote does not echo.
function ledgerFor({ row, quote = null, live = {}, propertyId = null, overpayment = null }) {
  const id = row && row.id ? Number(row.id) : null;
  let links = [];
  let refunds = [];
  let penalties = [];
  if (id) {
    try { links = paymentsPort.listLinksForStay(id); } catch { links = []; }
    try { refunds = financePort.listRefundsByReservation(id); } catch { refunds = []; }
    try { penalties = financePort.platformPenaltiesFor(id); } catch { penalties = []; }
  }
  // specs/payments/caution-live-from-property.md §3 — live from the property until received, then frozen.
  let cautionAmount = Number(row && row.cautionAmount) || 0;
  if (!(row && Number(row.cautionReceived || 0) === 1)) {
    const pid = Number(propertyId || (row && row.propertyId) || 0);
    const prop = pid ? reservationsControllerModel.findPropertiesDefaultCautionAmountById(db, pid) : null;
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
    obligations: id && financePort.refundObligationsReady() ? financePort.listRefundObligations(id, { status: 'open' }) : null,
    midStayNotes: parseMidStayNotes(row && row.midStaySettledNotes),
    cautionAmount,
    installmentPlan: id ? paymentsPort.installmentPlanFor(id) : null,
    storedAccommodationPreArrival: quote ? null : storedAccommodationPreArrivalOf(row),
    canRequest: Boolean(paymentsPort.paymentProviderSummary()),
    nightsUnavailable: id ? settleNightsUnavailable(id, links) : false,
    stayReadOnly: id ? paymentsPort.stayIsReadOnly(db, id) : false,
    nettedRefundIds: id && String(row.kind) === 'cancelled' ? financePort.nettedRefundIds(id) : null,
    providerLabel: (paymentsPort.declaredPaymentProvider() || {}).label || null,
    endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }),
    // specs/payments/mixed-method-payments.md rules 30-33 — the stay's split payments, shown on the rows they paid.
    settlements: id ? withBankDays(paymentsPort.listSettlementsFor(id)) : [],
    today: getTodayIsoDate(),
  });
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 18-19 — the dated bank tranches of a paid row, on the
  // stored fiche only: a quote preview (fired on every edit) is the form's live figures, never the bank's.
  return id && !quote ? decorateLedger(ledger, id) : ledger;
}
// specs/payments/payment-link-lifecycle.md rule 56 (review of #902, O3) — whether booking a payment to settle would land on
// closed or taken nights (the late booking then confirms nobody); asked only when such a payment exists.
function settleNightsUnavailable(id, links) {
  const isUnsettled = (...args) => paymentsPort.isUnsettledPayment(...args);
  if (!links.some(isUnsettled)) return false;
  const { unavailableNights } = require('../utils/closedStayDates');
  return Boolean(unavailableNights(db, id, { checkConflict: paymentsPort.checkConflict }));
}
// specs/payments/reservation-payment-ledger.md rule 16 — the accommodation of the stored pre-arrival schedule:
// acompte + solde minus the tourist tax they carry (none when it is collected on arrival). The ceiling
// of the acompte the stored ledger names, the one the save refuses beyond.
function storedAccommodationPreArrivalOf(row) {
  if (!row || !row.id) return null;
  let taxOnArrival = Number(row.touristTaxInComplement || 0) === 1;
  try {
    const { taxOnArrivalSql } = require('../../pricing/utils/touristTaxFreeze');
    const hit = reservationsControllerModel.findReservationsOnArrivalById(db, taxOnArrivalSql(), Number(row.id));
    if (hit) taxOnArrival = Boolean(hit.onArrival);
  } catch { /* the stored flag decides */ }
  const preArrival = Number(row.depositAmount || 0) + Number(row.balanceAmount || 0);
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 27 — the added guests' tax rides the complement, not this money.
  const taxHeld = Number(row.touristTaxTotal || 0) - Number(row.touristTaxAddedGuestsAmount || 0);
  return round2(Math.max(0, preArrival - (taxOnArrival ? 0 : taxHeld)));
}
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
  return Boolean(id) && !reservationsControllerModel.findClientsById(db, id);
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
  const row = reservationsControllerModel.findOptionsByIdAndCountsAsBedLinen(db, placeholders, ...ids);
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
    try { return (reservationsControllerModel.findResourcesQuantityById(db, resourceId) || {}).quantity; } catch { return 1; }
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
      try { return (reservationsControllerModel.findResourcesHeatUpMinutesById(db, resourceId) || {}).heatUpMinutes; } catch { return 0; }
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
// A refusal raised inside the creation transaction: thrown to roll the whole write back, then answered
// as the HTTP error it carries.
class CreationRefused extends Error {
  constructor(refusal) {
    super(refusal.body && refusal.body.error);
    this.refusal = refusal;
  }
}
// `refunded`: the stay's book refunds when the caller already read them in a batch.
function storedHeadlineOf(row, refunded) {
  if (!row) return null;
  const { quoteHeadline, storedNetTotal, storedWithheldTax } = require('../../pricing/utils/quoteHeadline');
  let refundsBookTtc = 0;
  try { refundsBookTtc = Number(refunded ?? financePort.refundTotalsByReservation(Number(row.id)).book ?? 0); } catch { refundsBookTtc = 0; }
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
  try { refundsTotal = Number(financePort.refundTotalsByReservation(Number(row.id)).book || 0); } catch { refundsTotal = 0; }
  return buildStoredSummary({
    row,
    db,
    touristTaxFigureOf: touristTaxFigureOfStoredReservation,
    vatRegime: vatRegimeModel.forRow(db, row),
    headline: storedHeadlineOf(row),
    refundsTotal,
    midStayRemaining: storedMidStayLines(row.endOfStayComplementDetail).reduce((sum, l) => sum + (Number(l.amount) || 0), 0),
  });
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
// specs/payments/disable-deposit-per-reservation.md rule 13 — « Sans acompte » as the save and the live quote apply it on
// a stored reservation: refused (0) when the stored acompte was collected by a payment link.
function depositDisabledOf(reservationId, requested) {
  if (!requested) return 0;
  return depositDisabledLockedReasonOf(reservationId) ? 0 : 1;
}
// Rule 13 — why the fiche cannot offer « Sans acompte »: the fiche greys the switch and says so.
function depositDisabledLockedReasonOf(reservationId) {
  return Number(reservationId) > 0 && financePort.acompteHeldByLink(db, reservationId) ? 'collected-by-link' : null;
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
// Loop r1 prod-data-3 — with the property's acompte switched off the engine ignores a typed acompte (schedule.js, rule 5).
function acompteOffRefusal(propertyId) {
  const property = reservationsControllerModel.findPropertiesDepositEnabledById(db, Number(propertyId));
  if (property && property.depositEnabled != null && Number(property.depositEnabled) !== 1) {
    return 'Le logement n’a pas d’acompte : aucun acompte ne peut être saisi.';
  }
  return isGeneralDepositOff(db) ? 'L’établissement ne demande pas d’acompte : aucun acompte ne peut être saisi.' : null;
}
const PLAN_ACOMPTE_TAKEN_BACK = 'Échéancier en place : supprimer l’échéancier d’abord.';

module.exports = { CLIENT_REQUIRED, CreationRefused, PLAN_ACOMPTE_TAKEN_BACK, TAX_IN_COMPLEMENT_LOCKED_MESSAGE, acompteOffRefusal, alertsForQuote, availabilityRefusalBody, changeoverErrorPayload, checkBabyBeds, checkCapacity, compositionRefusalBody, customTextChangesOf, depositDisabledLockedReasonOf, depositDisabledOf, gateInsurance, guestCapacityBreachOf, hasBedLinenOption, hasUnstoredAutoOption, insertResourceLines, ledgerFor, lineFactsForSave, maxNightsErrorPayload, normalisePlatform, pastUnlockRequested, refuseLockedSessionMove, refuseMisplacedSession, refuseSessionConflict, reservationNumberOverrideError, sameStayAsSold, stayIsOpenForLines, stayStartedNow, storedHeadlineOf, storedSummaryOf, unknownClient, withoutUnstoredAutoLines };
