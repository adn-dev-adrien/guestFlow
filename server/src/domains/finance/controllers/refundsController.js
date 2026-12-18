/**
 * Refunds controller — specs/payments/reservation-refunds.md.
 *
 * Orchestrates the « avoir » flow: read what the reservation actually billed, derive the still-
 * refundable lines, validate the operator's payload against the caps, persist, and hand back the
 * refreshed register. Every euro and every cap is decided here + in the pure `utils/refunds` — the
 * client only picks lines and amounts.
 *
 * Deliberately reachable on a past-locked reservation (rule 15): an early departure is discovered
 * after the stay by construction. Admin-only through the standard role guard.
 */

const { todayIso: localTodayIso } = require('../../../shared/localDate');
const defaultRefundsModel = require('../models/refundsModel');
const defaultReservationsModel = require('../../reservations/models/reservationsModel');
const database = require('../../../database');
const vatRegimeModel = require('../models/vatRegimeModel');
const { lineAllocationsContext } = require('../models/refundInputModel');
const { collectedAfterArrival } = require('../../pricing/utils/pricing/refunds/collected');
const paidLineJudgment = require('../../payments/utils/paidLineJudgment');
const { noteExcessByKey, noteExcessCents, reopenedCredit } = paidLineJudgment;
const {
  buildRefundableLines, validateRefundPayload, cancelledRefundBudget, collectedByLine, collectedLinesGone, refundDeletionRefusal, lastBookPaymentDateOf, capCashToLines, overpaymentRefusal, lineCapTtc, previewRefund, SELECTABLE_REFUND_METHODS,
} = require('../../pricing/utils/refunds');
const { comptaCollected, cashCollected } = require('../../pricing/utils/reservationSettlement');
const { bookedStayBuckets } = require('../../reservations/utils/cancelReservation');
const { taxRidesTheComplement } = require('../../pricing/utils/touristTaxFreeze');
const { bucketSharesOf, prepaidCentsOf } = require('../../pricing/utils/paymentTenders');
const paymentSettlementsModel = require('../../payments/models/paymentSettlementsModel');
const { frenchEuros } = require('../../../shared/money');
const { storedStayDiscount, netStayDiscountLines } = require('../../pricing/utils/stayDiscountStored');

function todayIso() {
  return localTodayIso();
}

// Nights of the stay are the unit the tourist tax is refunded in (spec §3.5 rule 27).
const { nightsBetween } = require('../../../shared/dateDays');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');

const METHOD_LABELS = { transfer: 'virement', cash: 'espèces', internal: 'caisse interne', card: 'carte', retained: 'indemnité' };

// S12 — the stay's history says a refund was made or taken back (the amount and the means, never a name).
function writeRefundHistory(reservationId, eventType, label, refund, verb) {
  if (!refund) return;
  const means = METHOD_LABELS[refund.method] || refund.method;
  require('../../reservations/models/reservationsModel').addHistoryEntry(Number(reservationId), eventType, [{
    field: 'refund', label, from: eventType === 'refundDeleted' ? `${frenchEuros(refund.totalTtc)} ${verb} (${means})` : null, to: eventType === 'refund' ? `${frenchEuros(refund.totalTtc)} ${verb} (${means})` : null,
  }]);
}
const recordRefundHistory = (reservationId, refund) => writeRefundHistory(reservationId, 'refund', 'Remboursement', refund, 'remboursés');
const recordRefundDeletion = (reservationId, refund) => writeRefundHistory(reservationId, 'refundDeleted', 'Remboursement supprimé', refund, 'remboursés');

function createRefundsController(deps = {}) {
  const refundsModel = deps.refundsModel || defaultRefundsModel;
  const reservationsModel = deps.reservationsModel || defaultReservationsModel;
  // Required lazily: the reservations controller requires this one.
  const storedOverpaymentTtc = deps.storedOverpaymentTtc || ((id) => {
    const over = require('../../reservations/controllers/reservationsController').storedOverpayment(id);
    return over ? Number(over.overpaymentTtc || 0) : 0;
  });
  const vatRateOf = deps.vatRateOf || ((reservation) => vatRegimeModel.rateForRow(database, reservation));
  // The stay's stored money lives in the database its models read: an injected model without its database reads no
  // booked split (rule 49 reading of 2026-11-02).
  const stayDatabase = deps.database || (deps.reservationsModel ? null : database);
  const installmentsModel = deps.installmentsModel || (deps.reservationsModel ? null : require('../../payments/models/installmentsModel'));

  // The whole read side of the feature: register + still-refundable lines + both total readings.
  // Reused by the three endpoints AND by the reservation payload, so the fiche never has to ask twice.
  function buildRegister(reservationId, preloadedReservation) {
    const reservation = preloadedReservation || reservationsModel.getByIdWithDetails(reservationId);
    if (!reservation) return null;
    const vatRate = vatRateOf(reservation);
    const refunds = refundsModel.listByReservation(reservationId);
    const refundTotals = refundsModel.totalsByReservation(reservationId);
    const receivedTtc = comptaCollected({ ...reservation, refundsBookTtc: refundTotals.book });
    // Mixed-method-payments rule 63 — a prepaid line is received money but never refundable in money.
    const prepaidTtc = stayDatabase ? prepaidCentsOf(paymentSettlementsModel.buildModel(stayDatabase).listFor(reservationId)) / 100 : 0;
    const collectedTtc = Math.max(0, round2(receivedTtc - prepaidTtc));
    // Rule 48 — a cancelled stay gives back only what it collected, the requalified part from the indemnity; the
    // caisse interne's money in the caisse interne only (reading of 2026-11-02, audit R15-L1).
    const cancelled = String(reservation.kind) === 'cancelled'
      ? cancelledRefundBudget({ collectedTtc: receivedTtc, prepaidTtc, cashCollectedTtc: cashCollected(reservation), refunds }) : null;
    const booked = stayDatabase ? bookedStayBuckets({ database: stayDatabase, reservationsModel, installmentsModel }, reservation, vatRate) : null;
    const taxOnArrival = stayDatabase ? taxRidesTheComplement(stayDatabase, reservation) : true;
    // specs/payments/mixed-method-payments.md rule 46 — the buckets paid with several methods, read for their share on each side.
    const splitShares = stayDatabase ? bucketSharesOf(paymentSettlementsModel.buildModel(stayDatabase).listFor(reservationId), reservation) : null;
    const lineAllocations = stayDatabase ? lineAllocationsContext(stayDatabase, reservationId) : null;
    // specs/devis/devis-discount-line.md rule 17 — a discounted stay's lines are read net of their family's stored share, as the books read them.
    const discount = storedStayDiscount(reservation);
    const options = discount ? netStayDiscountLines(reservation.options || [], discount.optionsCents) : (reservation.options || []);
    const resources = discount ? netStayDiscountLines(reservation.resources || [], discount.resourcesCents) : (reservation.resources || []);
    const lineReading = (cash) => collectedByLine({ reservation, options, resources, booked, cash, taxOnArrival, splitShares, lineAllocations });
    // Rule 51 (D15) — a live stay reads it too: its lines answer for what they collected, when its money can be read.
    const liveReadable = booked && (!(Number(reservation.installmentsPaidAmount) > 0) || booked.installments);
    const collected = cancelled || liveReadable ? lineReading(false) : null;
    const cashReading = cancelled && cancelled.cashCollectedTtc > 0 ? lineReading(true) : null;
    const refundableLines = buildRefundableLines({
      finalPrice: reservation.finalPrice,
      touristTaxTotal: reservation.touristTaxTotal,
      vatRate,
      options,
      resources,
      refunds,
      // Drives the per-night tourist-tax line (spec §3.5 rule 27).
      nights: nightsBetween(reservation.startDate, reservation.endDate),
      cancelled,
      // Rule 49 reading of 2026-11-02 — a cancelled stay's line offers at most what that line collected.
      collected,
      planBuckets: !cancelled && booked ? booked.installments : null,
      reservation: cancelled ? null : reservation,
      cashCollected: cashReading,
      complementCollected: Number(reservation.complementPaid) === 1,
      notePaidKeys: cancelled ? new Set(collectedAfterArrival(reservation).keys()) : null,
      goneLines: cancelled ? collectedLinesGone({ reservation, options, resources, collected, cashCollected: cashReading }) : [],
    });
    // Rule 48 reading of 2026-11-02 (review of PR #929, F4) — the caisse interne gives back only what its lines carry.
    if (cancelled) capCashToLines(cancelled, refundableLines);
    // Rule 51 — the ceiling of each line for each means, so the dialog only looks it up.
    for (const line of refundableLines) line.capByMethod = Object.fromEntries(SELECTABLE_REFUND_METHODS.map((m) => [m, lineCapTtc(line, m)]));
    return {
      reservation,
      vatRate,
      cancelled,
      payload: {
        refunds,
        refundableLines,
        refundTotals,
        // What the operator has actually banked so far, net of what was already given back — the
        // dialog's « ce remboursement dépasse le montant encaissé » caption (spec §6 rule 7). Same
        // authority as the finance views, never recomputed client-side.
        collectedTtc: cancelled ? round2(cancelled.collectedTtc + cancelled.cashLeftTtc) : collectedTtc,
      },
    };
  }

  // The judgment of `create`, up to the write: the preview asks it too, so the two cannot disagree (rule 1).
  // → `{ refund }` or `{ refusal: { status, code, error } }`.
  function judgeRefundRequest(id, register, body) {
    const { reservation, vatRate, payload, cancelled } = register;
    const validated = validateRefundPayload(body, {
      refundableLines: payload.refundableLines,
      finalPrice: reservation.finalPrice,
      touristTaxTotal: reservation.touristTaxTotal,
      alreadyRefundedTotal: payload.refundTotals.withCash,
      vatRate,
      today: todayIso(),
      cancelled,
      // Rule 50 (D10) — already net of the refunds made so far.
      liveCollectedTtc: payload.collectedTtc,
      // Reservation-refunds rule 53 (verification R35b, finding 5).
      lastBookPaymentDate: lastBookPaymentDateOf(reservation, {
        installments: installmentsModel ? installmentsModel.listFor(id) : [],
        settlements: stayDatabase ? paymentSettlementsModel.buildModel(stayDatabase).listFor(id) : [],
      }),
    });
    if (validated.error) return { refusal: { status: validated.status || 400, error: validated.error, code: validated.code } };

    // A refund opened on the trop-perçu (rule 42) cannot exceed what is still over-collected: a double click, a
    // stale tab or a renamed label would otherwise give the same money back twice.
    if (body && body.fromOverpayment === true) {
      const remaining = storedOverpaymentTtc(id);
      const asked = validated.refund.lines.filter((l) => !l.lineKey).reduce((sum, l) => sum + l.amountTtc, 0);
      const refused = overpaymentRefusal({ remainingTtc: remaining, askedTtc: asked, claimedTtc: Number(body.overpaymentTtc) });
      if (refused) return { refusal: refused };
    }
    return validated;
  }

  return {
    buildRegister,
    judgeRefundRequest,

    list(req, res) {
      const id = Number(req.params.id);
      const register = buildRegister(id);
      if (!register) return res.status(404).json({ error: 'Réservation non trouvée' });
      return res.json(register.payload);
    },

    preview(req, res) {
      const id = Number(req.params.id);
      const register = buildRegister(id);
      if (!register) return res.status(404).json({ error: 'Réservation non trouvée' });
      return res.json(previewRefund({
        body: req.body, refundableLines: register.payload.refundableLines, collectedTtc: register.payload.collectedTtc, cancelled: register.cancelled, judged: judgeRefundRequest(id, register, req.body),
      }));
    },

    create(req, res) {
      const id = Number(req.params.id);
      const register = buildRegister(id);
      if (!register) return res.status(404).json({ error: 'Réservation non trouvée' });

      const validated = judgeRefundRequest(id, register, req.body);
      if (validated.refusal) return res.status(validated.refusal.status).json({ error: validated.refusal.error, code: validated.refusal.code });
      const { reservation, cancelled } = register;

      // Owner O-6 — only a refund opened on the trop-perçu lowers it; the origin is what says so.
      if (req.body && req.body.fromOverpayment === true) validated.refund.origin = 'overpayment';
      // Loop t9 (D9-3 follow-up) — the refund, its history entry and the `lineLowered` rows it settles (with their `noteCents`) are one write:
      // a failure on the way leaves no refund without its settlement, nor a row settled by a refund that was never written.
      const writeRefund = () => {
        const refundId = refundsModel.create(id, validated.refund);
        recordRefundHistory(id, validated.refund, refundId);
        if (validated.refund.origin === 'overpayment') {
          // Loop t8 B8-2 — the note money freed and not given back yet goes first: the rest is the stay's own trop-perçu (a solde line lowered).
          const totalCents = Math.round(validated.refund.totalTtc * 100);
          let noteCents = stayDatabase && reservation.midStaySettledNotes ? noteExcessCents(stayDatabase, id, null, { notesOnly: true }) : 0;
          // Loop t9 B9-1 — a platform stay's arrival complement collected « caisse interne » is cash the till holds: a caisse-interne refund gives
          // that cash back first, so only what it gives beyond the complement's freed money is note money (rule 115 stamp, by means).
          if (noteCents > 0 && stayDatabase && validated.refund.method === 'internal' && Number(reservation.complementPaidCash || 0) === 1
            && paidLineJudgment.platformComplementClaims(reservation)) {
            const complementFreed = Math.max(0, noteExcessCents(stayDatabase, id) - noteCents);
            noteCents = Math.min(noteCents, Math.max(0, totalCents - complementFreed));
          }
          require('../models/refundObligationsModel').settleLoweredBy(id, refundId, totalCents, { noteCents });
        } else if (cancelled) {
          // Loop t6 S6-1 (pricing-components rule 106 d) — on a cancelled stay the cancellation dialog gives a note-paid line's money back on the
          // line itself: what it gives back on a line a note paid settles the `lineLowered` obligation held for that money. Loop t7 D7-2 — only on
          // the line it was held for: a key settles at most its note money beyond what the line charges now (`noteExcessByKey`), less what earlier
          // refunds on that key settled; a refund on a line still charged in full (another order) settles nothing.
          const obligations = require('../models/refundObligationsModel');
          const excess = stayDatabase ? noteExcessByKey(stayDatabase, id) : {};
          const given = new Map();
          for (const l of validated.refund.lines) {
            if (l.lineKey && excess[l.lineKey] > 0) given.set(l.lineKey, (given.get(l.lineKey) || 0) + Math.round(Number(l.amountTtc || 0) * 100));
          }
          for (const [key, cents] of given) {
            const settles = Math.min(cents, excess[key] - obligations.settledLoweredOn(id, key));
            if (settles > 0) obligations.settleLoweredBy(id, refundId, settles, { lineRef: key, noteCents: settles });
          }
        }
        return refundId;
      };
      const refundId = stayDatabase ? stayDatabase.transaction(writeRefund)() : writeRefund();
      const refreshed = buildRegister(id);
      return res.status(201).json({
        refund: refundsModel.getById(refundId),
        ...refreshed.payload,
      });
    },

    remove(req, res) {
      const id = Number(req.params.id);
      const refundId = Number(req.params.refundId);
      // Refunds rule 6 and payment-schedule rule 55 readings of 2026-11-02 — the retained avoir, and on a cancelled stay
      // any refund the cancellation already read, stay.
      const register = buildRegister(id);
      const target = register && register.payload.refunds.find((refund) => Number(refund.id) === refundId);
      const refunds = register && register.payload.refunds;
      // Payment-schedule rule 55 reading of 2026-11-02 (audit R16-L1) — refused only when it moved the avoir.
      const nettedIds = register && String(register.reservation.kind) === 'cancelled' ? refundsModel.nettedRefundIds(id) : null;
      const refusal = register && refundDeletionRefusal(target, refunds, register.reservation, nettedIds);
      if (refusal) return res.status(409).json(refusal);
      // Loop t9 D9-3 — the deletion, the reopen of what it settled and the rule-119 credit are one write: a failure on the way leaves the
      // refund in place, never a settled obligation pointing at a refund that no longer exists.
      const deleteRefund = () => {
        // Pricing-components rule 119 (loop t8 S8-3) — the money the deleted refund gave back is note credit again: what the stay still asks
        // absorbs it first (rule 104), only the rest is owed back, as if the refund had never been made — whatever was sold since.
        // Loop t9 B9-2 (rule 121) — taken BEFORE the refund row goes: the engine reads the stay's own money refunded from it.
        const credit = stayDatabase && register && String(register.reservation.kind) === 'reservation'
          ? reopenedCredit(stayDatabase, id, {
            quoteOf: (r) => require('../../reservations/utils/storedReservationQuote').quoteStoredReservation(stayDatabase, r),
            midStay: (lines) => reservationsModel.syncMidStayComplement(id, lines),
          })
          : null;
        if (!refundsModel.remove(id, refundId)) return false;
        require('../models/refundObligationsModel').reopenSettledBy(id, refundId);
        if (credit) credit.settle();
        recordRefundDeletion(id, target);
        return true;
      };
      const removed = stayDatabase ? stayDatabase.transaction(deleteRefund)() : deleteRefund();
      if (!removed) return res.status(404).json({ error: 'Remboursement non trouvé' });
      const refreshed = buildRegister(id);
      if (!refreshed) return res.status(404).json({ error: 'Réservation non trouvée' });
      return res.json(refreshed.payload);
    },
  };
}

const defaultController = createRefundsController();

module.exports = defaultController;
// NOT `create`: that name is already one of the controller's own handlers (POST /refunds), and
// overwriting it would make the route call the factory instead of the handler.
module.exports.createController = createRefundsController;
