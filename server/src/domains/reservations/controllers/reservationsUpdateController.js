/**
 * The fiche save endpoint: update, performUpdate and the long applyUpdate flow with its refusals and payment-link upkeep.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const balanceRaiseChoices = require('../utils/balanceRaiseChoice');
const { localNow } = require('../../../shared/localDate');
const { settleTaxFall } = require('../../pricing/utils/touristTaxFallBooking');
const db = require('../../../database');
const sessionEquipment = require('../utils/sessionEquipment');
const { splitPaidLineSessions } = require('../utils/paidLineSessions');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const { storedSaleFiguresOfRow } = require('../../pricing/utils/pricing/storedSaleFigures');
const { lineInputRefusal } = require('../../catalogue/utils/lineInputBounds');
const { stayShapeRefusal } = require('../utils/stayInputShape');
const { isWrongFieldType, WRONG_FIELD_TYPE } = require('../../settings/utils/bodyParserRefusal');
const { pricingUnchangedFromStored, pinStoredPricing, pinSaleDelta } = require('../utils/storedReservationQuote');
const { midStayQuoteInputs, scheduleQuoteInputs, resolvePlatformTakesDeposit, resolvePlatformPayoutDueDays, frozenTouristTaxInputs } = require('../utils/reservationQuoteContext');
const { resolvePlatformPaidGuests, resolvePlatformPaidAdults, resolvePlatformPaidOccupants } = require('../../../shared/platformPaidGuests');
const { validateStayFinance, financeErrorBody } = require('../../pricing/utils/financeValidation');
const { stayDiscountOf, hasStayDiscountFields, stayDiscountRefusal, stayDiscountHistoryText } = require('../../pricing/utils/stayDiscountInput');
const { stayDatesRefusal, stayDatesRefusalBody, stayItemDatesRefusal } = require('../../../shared/stayDates');
const { withdrawForStay } = require('../utils/datesTaken');
const { getNightBlocksFromTimes } = require('../utils/occupancy');
const { computeNextIcalSyncLocked } = require('../../pricing/utils/reservationHelpers');
const { buildAuditSnapshotFromPayload, computeAuditChanges } = require('../utils/reservationAudit');
const { saleChannel } = require('../../catalogue/utils/saleChannel');
const { settleStatementOptions, hasStatementOptions } = require('../utils/platformStatementOptions');
const { carriesMoney } = require('../utils/stayMoney');
const { unclaimedRise, unlockedPriceRefusal, platformSwitchRefusal } = require('../utils/savePriceGuards');
const { readsSaleLines } = require('../utils/saleLinesReaders');
const { judgeStayRules, stayMovement } = require('../utils/stayRuleJudgement');
const { typedCountsErrorPayload } = require('../utils/typedCounts');
const { emit: emitPluginEvent } = require('../../settings/ports/pluginHost');
const reservationsModel = require('../models/reservationsModel');
const bookingLinesModel = require('../models/bookingLinesModel');
const quotePostProcessors = require('../../catalogue/utils/quotePostProcessors');
const staySeams = require('../utils/staySeams');
const { composes: composesStay } = require('../../catalogue/utils/stayComposers');
const { toCents } = require('../../../shared/money');
const reservationsControllerModel = require('../models/reservationsControllerModel');
const sessionMoveLock = require('../utils/sessionMoveLock');
const propertyOptionDefaultsModel = require('../../catalogue/models/propertyOptionDefaultsModel');
const { carriedOfferedDefaultsToRestore } = require('../../catalogue/utils/propertyDefaultOptions');
const { carriedIncludedServicesToRestore } = require('../utils/composedIncludedServices');
const { readOnlyRefusal } = require('../utils/reservationReadOnly');
const stayClockModel = require('../models/stayClockModel');
const { fixedDiscountEuros } = require('../../pricing/utils/pricing/discounts');
const { midStayExtrasWindow, arrivalExtrasViolations, extrasContentChanged } = require('../utils/midStayExtrasWindow');
const { pricedCustomLinesNamingRows } = require('../utils/storedCustomLines');
const { withStoredLineContribs } = require('../utils/storedLineContribs');
const { createResultRecorder } = require('../utils/resultRecorder');
const { untickRefusal } = require('../utils/refundUntickGuard');
const { contribLinesOf, recordRemovedLineContribs } = require('../utils/removedLineContribs');
const { taxInComplementLockedReason, platformTakesTaxOnArrival } = require('../../pricing/utils/touristTaxFreeze');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const model = reservationsModel;
const { CLIENT_REQUIRED, CreationRefused, PLAN_ACOMPTE_TAKEN_BACK, TAX_IN_COMPLEMENT_LOCKED_MESSAGE, acompteOffRefusal, alertsForQuote, availabilityRefusalBody, changeoverErrorPayload, checkBabyBeds, checkCapacity, compositionRefusalBody, customTextChangesOf, depositDisabledOf, gateInsurance, hasBedLinenOption, hasUnstoredAutoOption, insertResourceLines, lineFactsForSave, maxNightsErrorPayload, normalisePlatform, pastUnlockRequested, refuseLockedSessionMove, refuseMisplacedSession, refuseSessionConflict, reservationNumberOverrideError, sameStayAsSold, stayIsOpenForLines, stayStartedNow, unknownClient, withoutUnstoredAutoLines } = require('./reservationsSupport');
const { carryStoredCustomContribs, enterMidStayExtrasWindow, numberAppendedLines, numberRepeatedCustomLabels, storedPaymentFlagsOf, withLineDiscounts, withPostedLineIds } = require('./reservationsMidStayWindow');
const { complementCreditPhantomCents, judgedOverpaymentOf, overpaymentIntroducedBy, storedOverpayment, syncLoweredObligations } = require('./reservationsOverpayment');
const { adjustedComplementChanges, complementOverrideMoved } = require('./reservationsArrivalPaymentController');

const { sanitiseGapKeys } = require('../utils/offeredGaps');
const { sanitiseEndOfStayKeys } = require('../utils/endOfStayOffers');
// Rule 12: an override the request moved is the operator's typed amount, which the keys it empties must not erase.
const typedOverrideOf = (body, stored) => (body.complementAmountOverride != null && Number(body.complementAmountOverride) !== Number(stored.complementAmountOverride) ? Number(body.complementAmountOverride) : null);
const { withAddedGuestsRemoved, releasedExtraUnitsOf, restoredPartyOf } = require('../utils/addedGuestsOffer');
const formatEurosFr = (n) => require('../utils/reservationLedger').formatEuros(n);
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
    const { floorPrice } = require('../utils/ledgerAmountEdit');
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
      const preview = performUpdate(id, req.body, { unlockPast, dryRun: true, askBalanceRaise: true });
      if (preview.status !== 200) return res.status(preview.status).json(preview.body);
      stale = financePort.staleLinks(open, preview.row);
      const paidLink = await financePort.findPaidStaleLink(stale, paymentsPort.activePaymentProvider());
      if (paidLink) {
        return res.status(409).json({
          error: `Le lien de ${formatEurosFr(Number(paidLink.amountCents) / 100)} vient d'être payé : montant non modifié.`,
          code: 'LINK_ALREADY_PAID',
        });
      }
    }
    const staleAfterAwait = staleFicheRefusal(id, req.body);
    if (staleAfterAwait) return res.status(staleAfterAwait.status).json(staleAfterAwait.body);
    const linesBefore = require('../models/extraSalesModel').lineIds(id);
    const rowBefore = model.getRow(id);
    const result = performUpdate(id, req.body, { unlockPast, askBalanceRaise: true });
    // Loop t1 D-2 — a line the operator added on the fiche is stamped as it is written (its sale date is today, never the booking's at the next boot);
    // loop t2 D2-1 — a line the stay already held keeps the booking's date.
    // Loop t3 T3-4 — …and where the save put its money (`rowBefore`: the buckets it started from).
    if (result.status === 200) require('../../pricing/models/pricingStayLines').stampFicheLines(db, id, new Date().toISOString(), linesBefore, { rowBefore });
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
    // The links of the devis converted into the stay keep the devis id.
    return linkOwnerIds(reservationId).flatMap((ownerId) => paymentsPort.listLinksForReservation(ownerId))
      .filter((l) => l.status === 'open');
  } catch {
    return [];
  }
}
// Rule 29 — retire every open link whose amount no longer matches the stored row, then deactivate it
// at the provider; a provider that cannot answer leaves the remote-deactivation marker for the poll.
async function retireStaleLinks(reservationId) {
  const row = model.getRow(Number(reservationId));
  if (!row) return;
  const retired = [];
  for (const link of financePort.staleLinks(openPaymentLinks(reservationId), row)) {
    retired.push(...paymentsPort.retireLinksForAmountChange(link.reservationId, link.type, financePort.linkAmountCents(link.type, row)));
  }
  if (retired.length === 0) return;
  try {
    await paymentsPort.deactivateAbandonedLinks(retired);
  } catch { /* the marker stays: the poll retries */ }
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
// `keepAutoTypes`: the auto-option types a sale gesture sells itself and so keeps on its pinned quote (the guest app's cot, `baby_bed`).
// `arrivalTimeChange` (specs/guest-app/guest-app-arrival-time.md rules 8, 14): the guest's change of arrival hour (`utils/arrivalTimeChange.js`) — the one gesture
// that keeps the `early_check_in` line it sells and, on a stay whose hour has passed unvalidated, may still move `checkInTime` (later only: the module judges it).
// `bedsFromPlan` (specs/guest-app/guest-app-party-and-beds.md rule 24): the bed counts come from a bed plan the guest validated, so the beds guard of `checkCapacity`
// (the property's own counters) does not judge them; the guest guard stays. Never a body field: a client cannot ask for it.
// `syncOwned` (grouped-platform-listings rule 9): the iCal import's own composition of a stay it just created leaves `icalSyncLocked` as it is.
// `guestsAdded` (same spec, rule 2bis): the guest app's addition of travellers, judged by `travellersOffer` against the guest capacity — a started stay takes the counts it moves.
// `silent`: a save played inside a transaction its caller rolls back (a SAS preview) — no plugin event, no payment-link retirement leaves it.
function performUpdate(reservationId, body, {
  unlockPast = false, dryRun = false, silent = false, sale = null, saleBase = null, unpaidLine = false, now = null, atArrival = false, equipmentBefore = null, arrivalTimeChange = false, askBalanceRaise = false, keepAutoTypes = [], bedsFromPlan = false, guestsAdded = false, syncOwned = false,
} = {}) {
  return stayClockModel.withNow(now, () => performUpdateNow(reservationId, body, {
    unlockPast, dryRun, silent, sale, saleBase, unpaidLine, atArrival, equipmentBefore, arrivalTimeChange, askBalanceRaise, keepAutoTypes, bedsFromPlan, guestsAdded, syncOwned,
  }));
}
function performUpdateNow(reservationId, body, {
  unlockPast, dryRun, silent, sale, saleBase, unpaidLine, atArrival, equipmentBefore, arrivalTimeChange, askBalanceRaise, keepAutoTypes, bedsFromPlan, guestsAdded, syncOwned,
}) {
  const res = createResultRecorder();
  if (!dryRun) {
    applyUpdate({ body, params: { id: reservationId } }, res, Boolean(unlockPast), {
      silent, sale: sale || null, saleBase, unpaidLine, atArrival, equipmentBefore, arrivalTimeChange, askBalanceRaise, keepAutoTypes, bedsFromPlan, guestsAdded, syncOwned,
    });
    const result = res.result();
    // specs/payments/payment-link-lifecycle.md rule 32 — every save path (fiche, SAS, plugins, platform intakes): a stay
    // that holds its nights after the save takes them from the unpaid requests it now covers. Never on a dry run.
    if (result.status === 200 && !silent) withdrawForStay(db, Number(reservationId));
    // specs/payments/direct-installments.md rule 17 — whoever saved (the fiche, a plugin, the SAS), the links that bill
    // an amount the save just changed are abandoned and deactivated; the poll retries should the provider fail.
    if (result.status === 200 && !silent) paymentsPort.retireChangedInstallmentLinks(reservationId);
    return result;
  }
  let preview = null;
  try {
    db.transaction(() => {
      applyUpdate({ body: structuredClone(body), params: { id: reservationId } }, res, Boolean(unlockPast), {
        silent: true, sale: sale || null, saleBase, atArrival, equipmentBefore, arrivalTimeChange, askBalanceRaise, keepAutoTypes, bedsFromPlan, guestsAdded,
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
const ARRIVAL_LINE_RENAME_MESSAGE = 'Une prestation ne peut plus être renommée une fois le séjour commencé.';
const ARRIVAL_EXTRAS_FROZEN_MESSAGE = 'Une prestation vendue à l\'arrivée ne peut être ni retirée ni réduite.';
const MID_STAY_EXTRAS_CLOSED_MESSAGE = 'Complément de fin de séjour déjà encaissé : décocher « payé » d’abord.';
function applyUpdate(req, res, pastUnlocked, {
  silent = false, sale = null, saleBase = null, unpaidLine = false, atArrival = false, equipmentBefore = null, arrivalTimeChange = false, askBalanceRaise = false, keepAutoTypes = [], bedsFromPlan = false, guestsAdded = false, syncOwned = false,
} = {}) {
  const storedBefore = model.getRow(Number(req.params.id));
  // specs/tech/reservations-backend-mvc.md rule 26 reading (audit R44-C-L3) — a stay that does not exist is refused before any
  // pricing or write: the insert used to reach the lines and fail on their foreign key (500).
  if (!storedBefore) return res.status(404).json({ error: 'Réservation non trouvée' });
  // specs/sas/offer-whole-complement.md rule 5 — « Tout offrir » on the fiche: the added people leave before anything is priced.
  const offeredGapsAsked = req.body.complementOfferedGaps;
  const offeredEndOfStayAsked = sanitiseEndOfStayKeys(req.body.endOfStayOfferedLines);
  let releasedUnits = {};
  let addedGuestsRemoved = false;
  if (req.body.removeAddedGuests === true) {
    const details = model.getByIdWithDetails(Number(req.params.id)) || {};
    const storedWithBasis = { ...storedBefore, complementGapBasis: details.complementGapBasis, options: details.options, resources: details.resources };
    releasedUnits = releasedExtraUnitsOf(storedWithBasis);
    // Only an unpaid complement gives people back (withAddedGuestsRemoved leaves the body as is otherwise): nothing is unlocked then.
    addedGuestsRemoved = Number(storedBefore.complementPaid || 0) !== 1 && Boolean(restoredPartyOf(storedWithBasis));
    req.body = withAddedGuestsRemoved(req.body, storedWithBasis);
  }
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
  // Grouped-platform-listings rule 10 — the iCal import composing its own stay (`syncOwned`, an internal option, never a body field) is not refused: the sync flags an overlap.
  const unavailable = storedBefore.kind === 'reservation' && !syncOwned ? staySeams.availabilityRefusal(req.body, storedBefore) : null;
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
  const planRefusal = paymentsPort.installmentPlatformChangeRefusal(id, req.body.platform);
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
      carriedLines: reservationsControllerModel.listReservationOptionsByReservationId(db, id),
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
  const balanceRaiseChoice = balanceRaiseChoices.CHOICES.includes(req.body.balanceRaiseChoice) ? req.body.balanceRaiseChoice : null;
  if (balanceRaiseChoice === 'complement' && existingReservation) {
    balanceRaiseChoices.routeAddedLinesToComplement(
      { options: reservationOptions, resources: reservationResources, customOptions: reservationCustomOptions },
      model.getStoredRouting(id),
    );
  }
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
    ? complementCreditPhantomCents(storedPaymentForQuote, saleBase || quote, require('../models/extraSalesModel').openLoweredCents(id)) : 0;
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
    const owedCents = require('../models/extraSalesModel').openLoweredCents(id);
    quote = withoutUnstoredAutoLines(pinSaleDelta(quote, storedPaymentForQuote, saleBase, { owedCents }), model.listCarriedOptionIds(id), [...(arrivalTimeChange && arrivalTimeChange.keepEarly ? ['early_check_in'] : []), ...(arrivalTimeChange && arrivalTimeChange.keepLate ? ['late_check_out'] : []), ...keepAutoTypes]);
  }
  const stayPinned = !keepPricing && Boolean(saleBase);
  // Complement-request spec rule 7 — the raise of an already requested balance is the operator's to place, once: asked by the fiche's own save only.
  if (askBalanceRaise && existingReservation && !balanceRaiseChoice && !saleBase && !pastReservationLocked) {
    const plan = paymentsPort.installmentPlanFor(id);
    const raise = balanceRaiseChoices.balanceRaiseQuestion({
      stored: storedPaymentForQuote, quote, links: paymentsPort.listLinksForStay(id), plan: plan && (plan.installments || []).length > 0 ? plan : null,
    });
    if (raise) {
      return res.status(409).json({
        error: `Le solde de ${formatEurosFr(raise.balanceCents / 100)} est déjà demandé. Ces options ajoutent ${formatEurosFr(raise.addedCents / 100)}.`,
        code: 'BALANCE_RAISE_CHOICE', balanceCents: raise.balanceCents, addedCents: raise.addedCents,
      });
    }
  }
  // specs/payments/direct-installments.md rule 62 — a hand-set complement can never carry a closed plan's rest. Judged on the quote the save stores (after the pin): a save that moves no money cannot trip it.
  if (existingReservation) {
    const planTarget = Math.max(0, Math.round(Number(quote.preArrivalAmount || 0) * 100) - require('../../pricing/utils/installmentPlan').collectedDepositCents(storedPaymentForQuote));
    const overrideRefusal = paymentsPort.newOverrideRefusal(db, { ...storedPaymentForQuote, id }, req.body.complementAmountOverride, { targetCents: planTarget });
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
  const renameRefusal = renamedLines.length > 0 ? paymentsPort.paidLineRenameRefusal(reservationsControllerModel.findStayRowById(db, Number(id)), renamedLines) : null;
  if (renameRefusal) return res.status(renameRefusal.status).json(renameRefusal.body);
  // Rule 123 (loop t12 S12-1) — nor onto the label of another free line of the stay: two lines would share one key, one payment.
  const takenRefusal = renamedLines.length > 0 ? paymentsPort.labelTakenRefusal(reservationCustomOptions, renamedLines) : null;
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
    ? reservationsControllerModel.listReservationOptionsOptionIdByReservationId(db, id)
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
      midStayWindow.baseline, midStayWindow.beforeLines, [...(quote.optionLines || []), ...(quote.resourceLines || [])], releasedUnits,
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
  const adjustRefusal = untickRefusal(storedPaymentForQuote, { ...adjustedComplementChanges(req.body), ...depositTakenBack }, financePort.listRefundsByReservation(id));
  if (adjustRefusal) return res.status(adjustRefusal.status).json(adjustRefusal.body);
  // specs/payments/mixed-method-payments.md rule 43 — a split acompte matched at the bank is not taken back by « Sans acompte ».
  const reconciledTakeBack = paymentsPort.takeBackReconciledRefusal(storedPaymentForQuote, depositTakenBack);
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
    if (arrivalTimeChange) { allowedLockedFields.add('checkInTime'); allowedLockedFields.add('checkOutTime'); }
    // Offer-whole-complement §3.5 rule 17 — « Tout offrir » on a started stay takes the added people back: the party the save carries is the one the server restored.
    if (guestsAdded) ['adults', 'teens', 'children', 'babies'].forEach((field) => allowedLockedFields.add(field));
    // The restored counts overwrite the body's (withAddedGuestsRemoved), babies untouched: only those three fields open.
    if (addedGuestsRemoved) ['adults', 'teens', 'children'].forEach((field) => allowedLockedFields.add(field));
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
        planClaim: paymentsPort.installmentPlanClaimOf(id, quote, savedPlatform),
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
  // specs/guest-app/guest-app-early-late-booking.md rule 16 — the guest lowering the hours until J-2: the trop-perçu is confirmed by the gesture itself and owed back.
  const guestLowering = Boolean(arrivalTimeChange && arrivalTimeChange.refund);
  if (!unpaidLine && !req.body.forceOverpayment && !guestLowering) {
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
        // The beds guard judges the counters when they move: a plan validated with extra beds leaves them above the property's own, and a later save of the party leaves them be.
        forceBeds: Boolean(forceCapacity) || bedsFromPlan || Boolean(existingReservation && sameNum(prev.singleBeds, effectiveSingleBeds) && sameNum(prev.doubleBeds, effectiveDoubleBeds)),
      });
      if (capacityError) return res.status(400).json({ error: capacityError });
    } else if (!composedStay && (!sameNum(prev.singleBeds, effectiveSingleBeds) || !sameNum(prev.doubleBeds, effectiveDoubleBeds))) {
      // A NULL stored count (an import) is « not set » for the comparison above, so a raise from NULL must still meet the beds
      // guard: NULL reads as 0 here, only the beds part runs, and a stored excess sent back unchanged is not a move.
      const bedsError = checkCapacity({
        propertyId, adults, children, teens, babies,
        singleBeds: effectiveSingleBeds, doubleBeds: effectiveDoubleBeds, forceCapacity: true, forceBeds: Boolean(forceCapacity) || bedsFromPlan,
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

  // `syncOwned` (grouped-platform-listings rule 9): the iCal import composing its own stay is no operator edit — the stay stays pristine.
  const nextIcalSyncLocked = syncOwned ? Number((existingReservation && existingReservation.icalSyncLocked) || 0) : computeNextIcalSyncLocked(existingReservation);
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
  const paidLines = paymentsPort.beginPaidLines(db, id);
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
    // specs/sas/offer-whole-complement.md rules 10-12, 13 — the gap lines the form offers, laid under the adjustment they stand for (an unpaid complement only).
    if (Array.isArray(offeredGapsAsked)) model.applyOfferedGaps(id, { keys: sanitiseGapKeys(offeredGapsAsked), typedOverride: typedOverrideOf(req.body, storedBefore), ...(keepPricing ? {} : { auto: quote.complementAmountAuto }) });
    // Rule 13 — the stored end-of-stay lines the form offers, through the departure SAS's own write point (a collected complement is closed).
    if (offeredEndOfStayAsked !== undefined) model.applyOfferedEndOfStayLines(id, offeredEndOfStayAsked);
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
    const planCents = () => require('../../pricing/utils/installmentPlan').storedPlanBucketCents(
      reservationsControllerModel.findDepositFactsById(db, id) || {});
    if (!(saleBase && Math.round(Number(quote.preArrivalAmount || 0) * 100) === planCents())) paymentsPort.syncInstallmentsAfterSave(id, quote);

    // Nights are never rewritten on a locked fiche, but its extras are while the window is open.
    const writesExtras = !pastReservationLocked || Boolean(midStayWindow);
    // specs/accounting/accounting-books-the-money-collected.md rule 17 (D11) — what the lines hold of the booked entries, before they go.
    const contribLinesBefore = writesExtras ? contribLinesOf(db, id) : null;
    lineIdsBefore = writesExtras ? require('../models/extraSalesModel').lineIds(id) : null;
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
    const paidLineRefusal = paidLines.finish({
      overpaid: Boolean(overpaidRefusal), forced: Boolean(req.body.forceOverpayment), lineDiscounts: req.body.lineDiscounts, hoursOnly: guestLowering,
    });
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
  if (!silent) publishCancelledLines(id, lineIdsBefore);
}
// specs/pricing/pricing-components.md rule 55 — the lines a save removed leave as an event, after the commit (an observer, never part of the save).
function publishCancelledLines(reservationId, before) {
  if (!before) return;
  const extraSalesModel = require('../models/extraSalesModel');
  const after = extraSalesModel.lineIds(reservationId);
  const refs = [...before].filter((ref) => !after.has(ref));
  if (refs.length) require('../../settings/ports/pluginHost').emit('extraSale.lineCancelled', { reservationId: Number(reservationId), refs });
}

module.exports = { formatEurosFr, ledgerAmountRefusal, performUpdate, staleFicheRefusal, update };
