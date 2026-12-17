/**
 * Finance read helpers shared by the finance model modules: a stay's « total de séjour » (net of commission,
 * off-books buckets excluded), nights between two days, today, the accounting closing month and the batch size of the
 * tourist-tax facts read.
 */

const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { round2 } = require('../../pricing/utils/paymentStatus');
const {
  midStayNotesTotal, refundsBook, arrivalPaymentAdjustment, platformPenalty, splitAdjustment, soldeCommissionOnBooks,
} = require('../../pricing/utils/reservationSettlement');
const fiscalYearUtil = require('../utils/fiscalYear');

function todayIso() {
  return localTodayIso();
}

function nightsBetween(startDate, endDate) {
  const ms = new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.round(ms / 86400000));
}

// specs/accounting/finance-overview-rework.md §3.1 + specs/platforms/fiche-total-sejour-net-of-commission.md — the « total de
// séjour » shown in the Suivi financier is the « total perçu sur le séjour » = what the operator actually
// earns = acompte + solde + complément d'arrivée + complément de fin de séjour, NET of the platform
// commission, with EVERY bucket EXCLUDED when settled via caisse interne (off-books). Direct →
// commission 0 → unchanged.
function totalSejour(r) {
  // specs/sas/collect-stay-payment-at-check-in.md §3.4 rule 18 — the acompte / solde joined the two
  // complements here: a stay collected in the caisse interne leaves the turnover too. « Hors
  // comptabilité » means out of what the operator declares earning, not merely out of the export,
  // and it is what keeps `comptaCollected + remainingToPay === totalSejour` true on such a stay.
  // A bucket that left the turnover takes ITS OWN commission with it, otherwise a cash-collected
  // OTA solde would leave a lone negative commission behind and break the invariant. A split solde takes only the share of
  // its commission the books carry (accounting-books-the-money-collected rule 18), exactly as `comptaCollected` does.
  const deposit = r.depositPaidCash ? 0 : Number(r.depositAmount || 0) - Number(r.acompteCommissionAmount || 0);
  const balance = r.balancePaidCash ? 0 : Number(r.balanceAmount || 0) - soldeCommissionOnBooks(r) - platformPenalty(r);
  const complement = r.complementPaidCash ? 0 : Number(r.complementAmount || 0);
  const endOfStay = r.endOfStayComplementPaidCash ? 0 : Number(r.endOfStayComplementAmount || 0);
  // specs/sas/arrival-payment-detail-and-adjustment.md rule 21 — a réduction accordée at the door lowers
  // what the operator earns exactly as a refund does, and a pourboire raises it. Applied here as well
  // as in `comptaCollected` so `comptaCollected + remainingToPay === totalSejour` keeps holding.
  // specs/payments/direct-installments.md rule 45 — an installment plan replaces the acompte and the solde (the
  // engine zeroes both): the plan's collected and still-due totals are the stay's pre-arrival money.
  const installments = round2(r.installmentsPaidAmount) + round2(r.installmentsUnpaidAmount);
  // specs/payments/mixed-method-payments.md rule 27 — a split payment's caisse-interne lines and geste commercial leave
  // the turnover; its reste à percevoir stays in it (still owed, counted by `remainingToPay`).
  const split = splitAdjustment(r);
  return round2(deposit + balance + complement + endOfStay + installments + midStayNotesTotal(r) - refundsBook(r)
    + arrivalPaymentAdjustment(r).net - split.offBooks - split.waived);
}

// `isSettled` (specs/accounting/finance-overview-rework.md §3.3), `remainingToPay`
// (specs/accounting/finance-operational-remaining-to-pay.md §3) and `comptaCollected` (« encaissé ») live in
// utils/reservationSettlement.js — the day-of-operations collection status and the refund dialog
// share the very same bucket rules (specs/planning/dashboard-collection-alert.md).

// Accounting closing month (specs/accounting/fiscal-year-and-nights-sold.md §3.1). A minimal test schema without
// the column — or a fresh install — degrades to 12 = calendar year, the pre-spec behaviour.
function getFiscalYearEndMonth(database) {
  try {
    const row = database.prepare('SELECT fiscalYearEndMonth FROM read_app_settings WHERE id = 1').get();
    return fiscalYearUtil.normaliseEndMonth(row && row.fiscalYearEndMonth);
  } catch {
    return fiscalYearUtil.DEFAULT_END_MONTH;
  }
}

const TAX_FACTS_CHUNK = 500;

module.exports = { todayIso, nightsBetween, totalSejour, getFiscalYearEndMonth, TAX_FACTS_CHUNK };
