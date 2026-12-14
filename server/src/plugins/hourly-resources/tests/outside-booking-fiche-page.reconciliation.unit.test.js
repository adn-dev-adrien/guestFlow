// specs/resources/outside-booking-fiche-page.md rule 28 — a visit paid on the fiche stays in the core standaloneSales module exactly as a mini-SAS payment does: the journal, « Autres fiches »
// and the day's card batch (reconciliation/matcher.js rule 31) count it with the amount actually received; a payment-link payment keeps its source. No reconciliation rule changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../../sdk/testing');
const f = require('./ficheFixture');
const standaloneSales = require('../../../domains/payments/utils/standaloneSales');
const standaloneSale = require('../../../domains/payments/utils/standaloneSale');

const { buildProposals } = optionalPlugin(() => require('../../online-payment/reconciliation/matcher'));
const { DAY } = f;
const skip = { skip: skipWithout(['online-payment']) };
const optionRef = (id) => `option:${id}`;

const salesOn = (day = DAY) => standaloneSales.list({ from: day, to: day });
const saleOfBooking = (id) => {
  const saleId = f.visits.saleIdOf(f.row(id));
  return salesOn().filter((sale) => String(sale.key).startsWith(`standalone:${saleId}`));
};
const stay = { reservationId: 1, ledgerKey: 'balance', label: 'Solde', channel: 'direct', platform: 'direct', expectedCents: 10000, grossCents: 10000, openCents: 10000, payoutRecorded: true, paid: true, expectedDate: DAY, dueDate: DAY, paidDate: DAY, reservation: { id: 1, lastName: 'Dupont', createdAt: DAY } };
const batch = (cents) => ({
  id: 't1', amountCents: cents, remainingCents: cents, currency: 'EUR', settledAt: `${DAY}T18:00:00.000Z`, counterpartyName: 'Paiements facturés', label: '', reference: `Paiements-En-Personne-${DAY.slice(8, 10)}-${DAY.slice(5, 7)}-${DAY.slice(0, 4)}`, note: '', operationType: '',
});

test('rule 28 — a visit paid by card on the fiche with an adjusted price is in standaloneSales with the amount actually received', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.callPage('writeSale', { id, body: { options: [{ articleRef: optionRef(f.beer), quantity: 2 }], ledger: { seance: 5500 } } });
  const paid = await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(5500), shortfall: null } });
  assert.equal(paid.code, 200);
  const [sale] = saleOfBooking(id);
  assert.deepEqual([sale.date, sale.totalCents, sale.cardCents, sale.booksCents], [DAY, 5500, 5500, 5500]);
});

test('rule 28 — a payment of the fiche is the same standalone sale as the mini SAS\'s for the same money', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const viaFiche = f.book();
  await f.callPage('pay', { id: viaFiche, body: { paidAt: DAY, tenders: f.card(5000), shortfall: null } });
  const viaSas = f.book();
  await f.call('commit', { id: viaSas, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } });
  const shape = (sale) => [sale.date, sale.totalCents, sale.cardCents, sale.booksCents, sale.label, sale.pluginId];
  assert.deepEqual(shape(saleOfBooking(viaFiche)[0]), shape(saleOfBooking(viaSas)[0]));
});

test('rule 28 — only the card part counts: a cash + card payment puts the card tender in the batch, the cash in none', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: [...f.cash(2000), ...f.card(3000)], shortfall: null } });
  const [sale] = saleOfBooking(id);
  assert.deepEqual([sale.totalCents, sale.cardCents], [5000, 3000]);
});

test('rule 28 — « Modifier » follows the money: the card amount of the sale is the corrected one, and none once the payment is cash', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(5000), shortfall: null } });
  const paymentId = (await f.callPage('getFiche', { id })).body.fiche.ledger.payments[0].paymentId;
  await f.callPage('amendPayment', { id, paymentId, body: { paidAt: DAY, tenders: [...f.card(3000), ...f.cash(2000)], shortfall: null } });
  assert.equal(saleOfBooking(id)[0].cardCents, 3000);
  const again = (await f.callPage('getFiche', { id })).body.fiche.ledger.payments[0].paymentId;
  await f.callPage('amendPayment', { id, paymentId: again, body: { paidAt: DAY, tenders: f.cash(5000), shortfall: null } });
  assert.ok(saleOfBooking(id).every((sale) => !(sale.cardCents > 0)));
});

test('rule 28 — the day\'s card batch counts the fiche\'s card payment with the amount received: the stay is proposed beside it and the reason names it', skip, async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  await f.callPage('writeSale', { id, body: { session: { adjustedCents: 4000 } } });
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(4000), shortfall: null } });
  const standalone = saleOfBooking(id);
  const out = buildProposals({ transactions: [batch(10000 + 4000)], receipts: [stay], standalone }).byTransaction.t1;
  assert.equal(out.proposal.allocations[0].amountCents, 10000);
  assert.deepEqual([out.proposal.standalone.count, out.proposal.standalone.cents], [1, 4000]);
  assert.deepEqual(out.proposal.standalone.payments.map((p) => p.cents), [4000], 'the payments it counts travel with the proposal (rule 30)');
  assert.match(out.proposal.reason, /dont 1 vente hors séjour/);
  const short = buildProposals({ transactions: [batch(10000 + 3000)], receipts: [stay], standalone }).byTransaction.t1;
  assert.equal(short.proposal, null, 'the 40 € received are counted first: 130 € leaves the stay 90 €, it no longer fits');
});

test('rule 28 — a payment-link payment keeps its source: it is the document\'s payment, not editable, and still a card sale of the day', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  await f.call('commit', { id, body: {} });
  const saleId = f.visits.saleIdOf(f.row(id));
  standaloneSale.receive(saleId, { method: 'card', amountCents: 5000, paidAt: DAY, source: 'payment-link:73' });
  assert.deepEqual(standaloneSale.paymentsOf(saleId).map((p) => p.source), ['payment-link:73']);
  assert.equal(saleOfBooking(id)[0].cardCents, 5000);
  const row = (await f.callPage('getFiche', { id })).body.fiche.ledger.payments[0];
  assert.equal(row.action, null);
  assert.ok(row.stateLabel.endsWith('lien de paiement'));
  const refused = await f.callPage('amendPayment', { id, paymentId: row.paymentId, body: { tenders: f.cash(5000) } });
  assert.equal(refused.body.code, 'PAYMENT_NOT_EDITABLE');
  assert.deepEqual(standaloneSale.paymentsOf(saleId).map((p) => p.source), ['payment-link:73'], 'the source is untouched');
});
