/**
 * The caisse interne of a stay, for display only (specs/accounting/finance-internal-cash-and-plugin-activity.md rules 1-6): what the
 * stay collected in cash that stays off the books (`reservationSettlement.cashCollected`), less the refunds paid back from the caisse
 * (`reservation_refunds.method = 'internal'`, i.e. `refundsWithCashTtc - refundsBookTtc`). Never added to the revenue nor to « Déjà payé ».
 *
 * Pure: the row comes in as the finance model reads it, nothing is read here.
 *
 *   internalCashOf(r)                       → euros, negative when a refund from the caisse is attributed to a stay with less cash
 *   internalCashMovements(r, { refunds })   → the dated, labelled lines of the detail table; their sum is `internalCashOf(r)`
 */

const { cashCollected, splitAdjustment, round2 } = require('../../reservations/utils/reservationSettlement');
const { parseNotes } = require('../../reservations/utils/midStayExtras');
const { parseGroup } = require('../../reservations/utils/arrivalPaymentGroup');

const refundsFromCaisse = (r) => round2(Number(r.refundsWithCashTtc || 0) - Number(r.refundsBookTtc || 0));

function internalCashOf(r = {}) {
  return round2(cashCollected(r) - refundsFromCaisse(r));
}

const BUCKETS = [
  ['deposit', 'depositPaid', 'depositPaidCash', 'depositAmount', 'depositPaidDate', 'Acompte payé en caisse'],
  ['balance', 'balancePaid', 'balancePaidCash', 'balanceAmount', 'balancePaidDate', 'Solde payé à l’arrivée'],
  ['complement', 'complementPaid', 'complementPaidCash', 'complementAmount', 'complementPaidDate', 'Complément d’arrivée'],
  ['endOfStay', 'endOfStayComplementPaid', 'endOfStayComplementPaidCash', 'endOfStayComplementAmount', 'endOfStayComplementPaidDate', 'Complément de fin de séjour'],
];

const day = (value, fallback) => (value ? String(value).slice(0, 10) : fallback);

/**
 * @param {object} r      the stay's row (with `attributionDate`)
 * @param {{ refunds?: Array<{ refundDate, totalTtc }>, splitDate?: string|null }} extra
 *   `refunds`: the stay's refunds paid from the caisse (`method = 'internal'`); `splitDate`: the day of its latest split payment.
 * @returns {Array<{ date, kind, nature, amount }>} in the order they happened, amounts in euros (a refund negative)
 */
function internalCashMovements(r = {}, { refunds = [], splitDate = null } = {}) {
  const fallback = r.attributionDate || String(r.endDate || '').slice(0, 10);
  const out = [];
  const add = (date, kind, nature, amount) => {
    const value = round2(amount);
    if (value !== 0) out.push({ date: day(date, fallback), kind, nature, amount: value });
  };
  for (const [kind, paid, cash, amount, paidDate, nature] of BUCKETS) {
    if (Number(r[paid] || 0) === 1 && Number(r[cash] || 0) === 1) add(r[paidDate], kind, nature, Number(r[amount] || 0));
  }
  for (const note of parseNotes(r.midStaySettledNotes)) {
    if (Number(note.paidCash || 0) === 1) add(note.paidDate, 'note', 'Note en cours de séjour', Number(note.total) || 0);
  }
  const group = parseGroup(r.arrivalPaymentGroup);
  if (group && group.cash === 1) add(group.at, 'group', 'Pourboire net d’un encaissement groupé', round2(r.arrivalPaymentTip) - round2(r.arrivalPaymentReduction));
  const split = splitAdjustment(r);
  add(splitDate, 'split', 'Part espèces d’un paiement en plusieurs moyens', split.offBooks - split.waivedCash);
  for (const refund of refunds) add(refund.refundDate, 'refund', 'Remboursement depuis la caisse', -Number(refund.totalTtc || 0));
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

module.exports = { internalCashOf, internalCashMovements, refundsFromCaisse };
