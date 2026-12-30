/**
 * Per-bucket settlement rules of a reservation — the single source of truth shared by the finance
 * views (specs/accounting/finance-overview-rework.md §3.3, specs/accounting/finance-operational-remaining-to-pay.md) and
 * the day-of-operations collection status (specs/planning/dashboard-collection-alert.md).
 *
 * A reservation is paid through four buckets: acompte, solde, complément d'arrivée, complément de
 * fin de séjour. Each one is either NOT APPLICABLE (zero amount, or a deposit opted out for this
 * reservation) or applicable and then settled/pending. « Settled » includes the caisse-interne
 * complements (specs/sas/cash-complement-and-endofstay-finance.md) — the money was collected, it just
 * stays off-books.
 *
 * Pure functions — unit-tested in tests/reservation-settlement.unit.test.js.
 */

const { parseNotes } = require('./midStayExtras');
const { parseGroup } = require('./arrivalPaymentGroup');
const { netOfCommission } = require('./pricing/platformPayment');

const { roundMoneyOrZero: round2 } = require('../../../shared/money');

// Operator-entered platform commission (acompte + solde), ≥ 0. 0 on direct bookings (NULL columns).
function platformCommission(r) {
  return round2(Number(r.acompteCommissionAmount || 0) + Number(r.platformCommissionAmount || 0));
}

// What the platform kept on the payout besides its commission (specs/accounting/reconciliation-assisted-matching.md
// rule 27): lost to the operator like a commission, but never counted as one. 0 without a declared penalty.
function platformPenalty(r = {}) {
  return round2(Math.max(0, Number(r.platformPenaltyAmount || 0)));
}

// No price recorded yet (a raw platform import): what is collected on site alone is not a price.
function nothingPriced(r = {}) {
  return ![r.finalPrice, r.depositAmount, r.balanceAmount].some((amount) => round2(amount) > 0);
}

/**
 * @param {object} r reservation row carrying the amount + paid columns of the four buckets.
 * @returns {{deposit:object, balance:object, complement:object, endOfStay:object}} each
 *          `{ amount, applicable, settled }` — `applicable` false means there is nothing to collect.
 */
function bucketStates(r = {}) {
  const deposit = round2(r.depositAmount);
  const balance = round2(r.balanceAmount);
  const complement = round2(r.complementAmount);
  const endOfStay = round2(r.endOfStayComplementAmount);
  return {
    // A deposit disabled per reservation (specs/payments/disable-deposit-per-reservation.md) has literally
    // nothing to collect — not applicable rather than "settled".
    deposit: {
      amount: deposit,
      applicable: deposit > 0 && !r.depositDisabled,
      // specs/sas/collect-stay-payment-at-check-in.md §3.4 rule 17 — a stay collected at the door in the
      // caisse interne is settled like a cash complement: the money is in, it just stays off-books.
      settled: Boolean(r.depositPaid) || Boolean(r.depositPaidCash),
    },
    balance: {
      amount: balance,
      applicable: balance > 0,
      settled: Boolean(r.balancePaid) || Boolean(r.balancePaidCash),
    },
    complement: {
      amount: complement,
      applicable: complement > 0,
      settled: Boolean(r.complementPaid) || Boolean(r.complementPaidCash),
    },
    endOfStay: {
      amount: endOfStay,
      applicable: endOfStay > 0,
      settled: Boolean(r.endOfStayComplementPaid) || Boolean(r.endOfStayComplementPaidCash),
    },
    // specs/payments/direct-installments.md rule 5 — an installment plan replaces the acompte and the solde; the
    // stay's row carries its collected and still-due totals (models/installmentsModel).
    installments: {
      amount: round2(round2(r.installmentsPaidAmount) + round2(r.installmentsUnpaidAmount)),
      applicable: round2(r.installmentsPaidAmount) + round2(r.installmentsUnpaidAmount) > 0,
      settled: round2(r.installmentsUnpaidAmount) === 0,
    },
  };
}

/**
 * specs/payments/mixed-method-payments.md rules 16, 27 — what the split payments of a stay take off the books.
 * The stay's row carries the aggregates (models/paymentSettlementsModel); a row without them reads 0.
 *   offBooks    cash lines put in the caisse interne on a payment otherwise on the books
 *   waived      gestes commerciaux on such payments
 *   waivedCash  gestes commerciaux on a payment entirely in the caisse interne
 *   due         « reste à percevoir » still to collect on a payment marked paid
 */
function splitAdjustment(r = {}) {
  return {
    offBooks: round2(r.splitOffBooksAmount),
    waived: round2(r.splitWaivedAmount),
    waivedCash: round2(r.splitWaivedCashAmount),
    due: round2(r.splitShortfallDue),
  };
}

// specs/accounting/finance-overview-rework.md §3.3 — a reservation is « soldé » when every applicable component
// is paid OR marked caisse interne. A non-applicable component is trivially settled. A split payment
// that left a « reste à percevoir » is not (specs/payments/mixed-method-payments.md rule 16).
function isSettled(r) {
  return Object.values(bucketStates(r)).every((b) => !b.applicable || b.settled) && splitAdjustment(r).due <= 0;
}

// « Reste à payer » = the real outstanding amount (specs/accounting/finance-operational-remaining-to-pay.md §3):
// the SUM of the still-owed buckets only — a bucket already paid (incl. a caisse-interne complement)
// or a disabled deposit is NOT counted. Equals 0 exactly when isSettled(r) is true. This is the
// counterpart of comptaCollected and is what the « Suivi opérationnel » must show (the shared
// computePaymentStatus.remainingDue only nets deposit + balance and ignores the complements).
function remainingToPay(r) {
  // Net of the platform commission of each STILL-UNPAID échéance, so it stays consistent with the
  // « total perçu » : comptaCollected(r) + remainingToPay(r) === totalSejour(r). Direct → commission 0.
  // The commission is subtracted whatever the bucket amount (a zero bucket carrying a commission is
  // degenerate data, but the invariant above must hold on it too) — hence the raw flags here rather
  // than bucketStates' `applicable`.
  const acompteComm = Number(r.acompteCommissionAmount || 0);
  const soldeComm = Number(r.platformCommissionAmount || 0);
  const deposit = (!r.depositDisabled && !r.depositPaid && !r.depositPaidCash)
    ? netOfCommission({ amount: r.depositAmount, commission: acompteComm }) : 0;
  const balance = (!r.balancePaid && !r.balancePaidCash) ? netOfCommission({ amount: r.balanceAmount, commission: soldeComm, penalty: platformPenalty(r) }) : 0;
  const complement = (!r.complementPaid && !r.complementPaidCash) ? Number(r.complementAmount || 0) : 0;
  const endOfStay = (!r.endOfStayComplementPaid && !r.endOfStayComplementPaidCash) ? Number(r.endOfStayComplementAmount || 0) : 0;
  // Reservation-payment-ledger rule 73 (audit R42-M-L1) — a cancellation writes the unpaid installments off (« Solde
  // abandonné ») and a cancelled fiche draws no plan row: nothing of the plan is still to collect.
  const installments = r.kind === 'cancelled' ? 0 : round2(r.installmentsUnpaidAmount);
  return round2(deposit + balance + complement + endOfStay + installments + splitAdjustment(r).due);
}

/**
 * What the guest still owes ON THE STAY ITSELF at check-in — the amount the arrival SAS asks for
 * (specs/sas/collect-stay-payment-at-check-in.md §3.1).
 *
 * GROSS on purpose: this is the money that physically changes hands at the door, so — unlike
 * `remainingToPay`, which answers « what will I actually receive? » — the platform commission is NOT
 * netted out. It stays owed to the platform and is settled with it later.
 *
 * A last-minute stay carries no acompte (pricing.js routes everything to the solde), so `total` is
 * then the whole solde.
 *
 * @param {object} r reservation row.
 * @returns {{ total:number, deposit:object, balance:object }} each bucket `{ amount, applicable,
 *          settled, due }` — `due` is the part this step would collect (0 when already settled).
 */
function stayDueAtArrival(r = {}) {
  const { deposit, balance, installments } = bucketStates(r);
  const due = (b) => (b.applicable && !b.settled ? b.amount : 0);
  // Rule 36 — what an installment plan still owes is due at the door too; it is what the row says is unpaid.
  const installmentsDue = round2(r.installmentsUnpaidAmount);
  return {
    total: round2(due(deposit) + due(balance) + installmentsDue),
    deposit: { ...deposit, due: due(deposit) },
    balance: { ...balance, due: due(balance) },
    installments: { ...installments, due: installmentsDue },
  };
}

// specs/accounting/fiscal-year-and-nights-sold.md §3.2 — the ACCOUNTING ATTRIBUTION DATE of a reservation: the
// date its solde was collected, or its departure date when the solde was never collected (unpaid, or
// no solde at all because the stay was fully prepaid on the acompte). The books are kept on a cash
// basis, so this — not the departure — is what attaches a stay, its turnover AND its nights to a
// fiscal year. One date per reservation: the acompte, the complements and the mid-stay notes follow
// the solde, they are never attributed separately (rule 7).
//
// Mirrored in SQL by financeModel's ATTRIBUTION_DATE_SQL; the two are pinned together by
// tests/finance-attribution-date.unit.test.js.
function attributionDate(r = {}) {
  // A plan fully collected: the day its last installment was (rule 37).
  const planDone = String(r.installmentsLastPaidDate == null ? '' : r.installmentsLastPaidDate).trim();
  if (planDone) return planDone.slice(0, 10);
  const paidDate = String(r.balancePaidDate == null ? '' : r.balancePaidDate).trim();
  if (r.balancePaid && paidDate) return paidDate.slice(0, 10);
  return String(r.endDate == null ? '' : r.endDate).slice(0, 10);
}

// « Notes en séjour » already collected (specs/sas/mid-stay-notes.md §3.4 rule 15): book money by
// default, caisse-interne ones only when explicitly asked for.
function midStayNotesTotal(r, { withCash = false } = {}) {
  return round2(parseNotes(r.midStaySettledNotes)
    .filter((n) => withCash || Number(n.paidCash || 0) === 0)
    .reduce((s, n) => s + (Number(n.total) || 0), 0));
}

// specs/payments/reservation-refunds.md §3.3 rule 19 — book-money refunds (virement / espèces) already given
// back. Rows read without the refund columns (minimal test schemas) degrade to 0.
function refundsBook(r) {
  return round2(Number(r.refundsBookTtc || 0));
}

/**
 * specs/sas/arrival-payment-detail-and-adjustment.md §3.2-§3.3 — the single arrival payment was made for
 * LESS than the buckets add up to (a réduction accordée on the accommodation) or for more (a
 * pourboire). Modelled on the refund: an amount the readers subtract, never a bucket rewritten.
 *
 * A **caisse-interne** group is off the books whole — its buckets already count for nothing, so its
 * réduction must count for nothing either; subtracting it there would push the collected total
 * negative on money that was never in the books to begin with.
 */
function arrivalPaymentAdjustment(r = {}) {
  const group = parseGroup(r.arrivalPaymentGroup);
  if (!group || group.cash === 1) return { reduction: 0, tip: 0, net: 0 };
  const reduction = round2(r.arrivalPaymentReduction);
  const tip = round2(r.arrivalPaymentTip);
  return { reduction, tip, net: round2(tip - reduction) };
}

// « Encaissé » = what the operator has actually RECEIVED so far = every component marked paid,
// EXCLUDING caisse interne, NET of the platform commission of each paid échéance and NET of the
// refunds already sent back. Direct → commission 0 → the plain paid sum.
function comptaCollected(r) {
  const acompteComm = Number(r.acompteCommissionAmount || 0);
  const soldeComm = soldeCommissionOnBooks(r);
  return round2(
    (r.depositPaid && !r.depositPaidCash ? Number(r.depositAmount || 0) - acompteComm : 0)
    + (r.balancePaid && !r.balancePaidCash ? Number(r.balanceAmount || 0) - soldeComm - platformPenalty(r) : 0)
    + (r.complementPaid && !r.complementPaidCash ? Number(r.complementAmount || 0) : 0)
    + (r.endOfStayComplementPaid && !r.endOfStayComplementPaidCash ? Number(r.endOfStayComplementAmount || 0) : 0)
    + round2(r.installmentsPaidAmount)
    // A note only exists once collected — it is never « pending » (specs/sas/mid-stay-notes.md rule 16).
    + midStayNotesTotal(r)
    // …and a refund is money already given back (specs/payments/reservation-refunds.md rule 18).
    - refundsBook(r)
    // …and the single arrival payment may have been made for less (réduction) or more (pourboire)
    // than its buckets: what the operator received is what the bank shows.
    + arrivalPaymentAdjustment(r).net
    // …and a split payment counts only its lines on the books (specs/payments/mixed-method-payments.md rule 27).
    - splitBooksDeduction(r),
  );
}

// specs/accounting/accounting-books-the-money-collected.md rules 18 and 26 (loop 2 round 3, D-L2-11) — the solde's commission counts PRO RATA of the share of
// the solde the books carry, like the journal's `scaleEntry`: the caisse-interne share is off the books, so is its share of the
// commission. The off-books share is the caisse-interne lines, the reste à percevoir and the geste's part on those lines.
function soldeCommissionOnBooks(r) {
  const comm = Number(r.platformCommissionAmount || 0);
  const balance = Number(r.balanceAmount || 0);
  if (!(comm > 0) || !(balance > 0) || !r.balancePaid || r.balancePaidCash) return comm;
  // Round 4 third pass (accounting-export-e3) — the solde's OWN share, written by the settlements' sync as the journal reads it: a split complement never moves it.
  if (r.splitSoldeBooksShare != null) return round2(comm * Math.min(1, Math.max(0, Number(r.splitSoldeBooksShare))));
  const a = splitAdjustment(r);
  // The geste commercial keeps its commission (the journal's `bookedFigures` leaves it in the share); only the part of it that
  // was waived on the caisse-interne lines goes off the books with them.
  const received = balance - a.waived - a.due;
  const waivedOffBooks = received > 0 ? a.waived * Math.min(1, a.offBooks / received) : 0;
  const share = Math.min(1, Math.max(0, 1 - (a.offBooks + a.due + waivedOffBooks) / balance));
  return round2(comm * share);
}

// What a split payment's target counts for less than its marked amount on the books: its caisse-interne
// lines, its geste commercial, and its reste à percevoir (that one counts in `remainingToPay`).
function splitBooksDeduction(r) {
  const a = splitAdjustment(r);
  return round2(a.offBooks + a.waived + a.due);
}

/**
 * specs/payments/reservation-refunds.md rule 48 reading of 2026-11-02 — what the caisse interne collected on a stay: the buckets
 * paid there (gross: no platform takes a commission on money handed over at the door), its notes, and the réduction or
 * pourboire of a caisse-interne arrival payment. The counterpart of `comptaCollected`, which leaves all of it out.
 */
function cashCollected(r = {}) {
  const inCash = (paid, cash, amount) => (Number(r[paid] || 0) === 1 && Number(r[cash] || 0) === 1 ? Number(r[amount] || 0) : 0);
  const group = parseGroup(r.arrivalPaymentGroup);
  const groupNet = group && group.cash === 1 ? round2(round2(r.arrivalPaymentTip) - round2(r.arrivalPaymentReduction)) : 0;
  return round2(
    inCash('depositPaid', 'depositPaidCash', 'depositAmount')
    + inCash('balancePaid', 'balancePaidCash', 'balanceAmount')
    + inCash('complementPaid', 'complementPaidCash', 'complementAmount')
    + inCash('endOfStayComplementPaid', 'endOfStayComplementPaidCash', 'endOfStayComplementAmount')
    + round2(midStayNotesTotal(r, { withCash: true }) - midStayNotesTotal(r))
    + groupNet
    // specs/payments/mixed-method-payments.md rule 27 — the cash lines of a split payment kept on the books, less the
    // geste commercial of one entirely in the caisse.
    + splitAdjustment(r).offBooks - splitAdjustment(r).waivedCash,
  );
}

module.exports = {
  nothingPriced,
  cashCollected,
  bucketStates, isSettled, remainingToPay, platformCommission, platformPenalty, attributionDate, stayDueAtArrival,
  midStayNotesTotal, refundsBook, comptaCollected, arrivalPaymentAdjustment, round2,
  splitAdjustment, splitBooksDeduction, soldeCommissionOnBooks,
  // specs/pricing/pricing-components.md §3 rule 72 — SETTLEMENT's face outside the pricing folder re-exports what is owed back (REFUNDS' `owed`).
  refundsOwed: require('./pricing/refunds/owed'),
};
