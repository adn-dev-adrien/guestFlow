/**
 * The money of a stay the establishment really holds (specs/plugins/meetch-cancellation-insurance.md rule 38), in cents.
 *
 * A method that reaches the bank (card, cheque, transfer — payment links included — and a mark with no method) counts once
 * the bank reading says its ledger row is reconciled (`done`; `awaited` and `gap` do not count, a mere date to correct does). A method that never does
 * (espèces, caisse interne, chèques-vacances, « autre », a prepaid instrument) counts as received: the ledger treats it as
 * collected and nothing will ever confirm it.
 */
const { toCents } = require('../../../shared/money');
const { BANK_METHODS } = require('../../pricing/utils/paymentTenders');
const { parseGroup } = require('../../pricing/utils/arrivalPaymentGroup');
const { bankStatesOf } = require('./pluginLedgerTranches');
const paymentSettlementsModel = require('../models/paymentSettlementsModel');
const installmentsModel = require('../models/installmentsModel');

const BUCKETS = [
  ['deposit', 'depositPaid', 'depositPaidCash', 'depositAmount', ['deposit']],
  ['balance', 'balancePaid', 'balancePaidCash', 'balanceAmount', ['balance']],
  ['complement', 'complementPaid', 'complementPaidCash', 'complementAmount', ['complement', 'checkoutComplement']],
  ['endOfStayComplement', 'endOfStayComplementPaid', 'endOfStayComplementPaidCash', 'endOfStayComplementAmount', ['endOfStayComplement']],
];

function moneyInHandCents(db, row, { statesOf = bankStatesOf } = {}) {
  const states = statesOf(row.id);
  // A gap of tone `warning` is a credit matched to the cent whose date on the fiche is in another month: the money is there.
  const inBank = (found) => Boolean(found) && (found.state === 'done' || (found.state === 'gap' && found.tone === 'warning'));
  const reconciled = (...keys) => keys.some((key) => inBank(states.get(key)));
  const settlements = paymentSettlementsModel.buildModel(db).listFor(row.id);
  const installments = installmentsModel.buildModel(db).listFor(row.id);
  const covered = new Set();
  let cents = 0;

  for (const settlement of settlements) {
    const parts = settlement.parts || [];
    let keys = parts.map((part) => part.kind);
    if (settlement.targetKind === 'arrivalGroup') keys = ['group'];
    else if (settlement.targetKind === 'installment') {
      const installment = installments.find((i) => String(i.id) === String(settlement.targetKey));
      keys = installment ? [`installment-${installment.number}`] : [];
      covered.add(`installment:${settlement.targetKey}`);
    } else if (keys.includes('complement')) keys.push('checkoutComplement');
    parts.forEach((part) => covered.add(part.kind));
    const banked = reconciled(...keys, `settlement-${settlement.id}`);
    for (const tender of settlement.tenders || []) {
      if (!BANK_METHODS.has(tender.method) || banked) cents += Number(tender.amountCents) || 0;
    }
  }

  const group = parseGroup(row.arrivalPaymentGroup);
  if (group && settlements.every((s) => s.targetKind !== 'arrivalGroup')) {
    if (group.cash === 1 || group.cash === true || reconciled('group')) cents += toCents(group.total);
    group.buckets.forEach((bucket) => covered.add(bucket));
  }

  for (const [bucket, paid, cash, amount, keys] of BUCKETS) {
    if (covered.has(bucket)) continue;
    const inCash = Number(row[cash] || 0) === 1;
    if (inCash || (Number(row[paid] || 0) === 1 && reconciled(...keys))) cents += toCents(row[amount]);
  }

  for (const installment of installments) {
    if (Number(installment.paid) !== 1 || covered.has(`installment:${installment.id}`)) continue;
    const method = String(installment.paidMethod || '');
    const offBank = ['cash', 'internal', 'other'].includes(method);
    if (offBank || reconciled(`installment-${installment.number}`)) cents += Number(installment.amountCents) || 0;
  }
  return cents;
}

module.exports = { moneyInHandCents };
