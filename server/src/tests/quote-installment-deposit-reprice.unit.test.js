// specs/payments/quote-full-or-installments.md rules 16, 17 and the edge case « Devis re-priced » — the « Payer l'acompte » link follows the offer:
// a re-price retires the open link, a manual conversion retires it too, and a stale link that was paid anyway is never converted by itself:
// the money goes to the home's « Virement à rattacher à un devis ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');
const { ensureInstallmentDepositLink } = require('../domains/payments/utils/paymentRequestService');
const { installmentDepositOf, installmentDepositComponents } = require('../domains/pricing/utils/quoteInstallmentDeposit');
const { processPaidLink } = require('../domains/payments/utils/paymentPollRunner');
const { transfersCard } = require('../domains/devis/utils/devisPaymentsHome');

const { db, inDays } = f;
f.seed();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

let week = 80;
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
const bodyOf = (id, over = {}) => {
  const row = rowOf(id);
  return f.stayBody({ startDate: row.startDate, endDate: row.endDate, ...over });
};
function sentDevis() {
  week += 1;
  const created = devisModel.create(f.stayBody({ startDate: inDays(120 + 7 * week), endDate: inDays(123 + 7 * week) }));
  assert.ok(created.data, JSON.stringify(created));
  devisModel.recordOfferSnapshot(created.data.id);
  return created.data.id;
}
const provider = () => {
  let n = 0;
  return {
    id: 'qonto', label: 'Qonto',
    createLink: async () => { n += 1; return { id: `rp_${n}`, url: `https://pay.example.test/rp/${n}`, status: 'open', expiresAt: '0001-01-01T00:00:00Z' }; },
    cancelLink: async () => {}, getPayment: async () => ({ paid: false, pending: false }),
  };
};
const depsOf = (p) => ({
  database: db, paymentLinksModel, provider: p,
  installmentDepositOf: (id) => installmentDepositOf(db, id),
  resolveInstallmentDepositItems: (id) => installmentDepositComponents(db, id),
});
const pay = (link, extra = {}) => processPaidLink({
  database: db, devisModel, paymentLinksModel, link: paymentLinksModel.findById(link.id),
  paidPayment: { paid: true, paymentId: `pay_${link.id}`, paidAt: new Date().toISOString() }, checkConflict: () => false, ...extra,
});

test('rule 17 — a re-price retires the open « Payer l\'acompte » link; a save that changes nothing keeps it', async () => {
  const id = sentDevis();
  const link = await ensureInstallmentDepositLink(depsOf(provider()), id);
  assert.equal(devisModel.update(id, bodyOf(id)).ok, true);
  assert.equal(paymentLinksModel.findById(link.id).status, 'open', 'same offer: the link stands');
  const saved = devisModel.update(id, bodyOf(id, { customPrice: '2400' }));
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const after = paymentLinksModel.findById(link.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelReason, 'amount-changed');
  assert.notEqual(installmentDepositOf(db, id).amountCents, link.amountCents, 'the offer did move');
});

test('rule 17 — a manual conversion withdraws the open « Payer l\'acompte » link (it would land with no Acompte to mark)', async () => {
  const id = sentDevis();
  const link = await ensureInstallmentDepositLink(depsOf(provider()), id);
  const converted = devisModel.convertToReservation(id, {});
  assert.ok(converted.data, JSON.stringify(converted));
  const after = paymentLinksModel.findById(link.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelReason, 'settled');
  assert.ok(after.remoteCancelPendingAt, 'withdrawn at the provider like the others');
});

test('edge case « Devis re-priced » — a stale link paid anyway converts nothing and goes to the home row', async () => {
  const id = sentDevis();
  const link = await ensureInstallmentDepositLink(depsOf(provider()), id);
  // The link was minted at the old offer; the devis moved without the save path retiring it (a write the model does not see).
  db.prepare('UPDATE reservations SET depositAmount = depositAmount + 300 WHERE id = ?').run(id);
  const notified = [];
  const result = await pay(link, { notifyPaidAfterCancel: async (l) => { notified.push(l.id); } });
  assert.equal(result.effect, 'devis-repriced', JSON.stringify(result));
  assert.equal(rowOf(id).convertedReservationId, null, 'not converted');
  assert.deepEqual(notified, [link.id], 'the operator is told');
  const row = transfersCard(db).find((r) => r.devisId === id);
  assert.ok(row, 'a home row « Virement à rattacher à un devis »');
  assert.equal(row.reason, 'Le devis a changé depuis son envoi');
  assert.equal(row.canConfirm, false);
});

test('rule 17 — a link that still asks installment 1 of the offer converts as before', async () => {
  const id = sentDevis();
  const link = await ensureInstallmentDepositLink(depsOf(provider()), id);
  const result = await pay(link, { sendConfirmation: async () => {} });
  assert.equal(result.effect, 'converted', JSON.stringify(result));
  assert.equal(transfersCard(db).filter((r) => r.devisId === id).length, 0);
});
