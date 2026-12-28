// specs/resources/outside-booking-fiche-page.md rules 28, 30, 41 — the money of every bucket is standalone-sale money: a card payment taken with the departure SAS is a payment of the visit's
// document, so `standaloneSales.list` (the journal, « Autres fiches », the card batch of reconciliation/matcher.js rule 31) counts it with the amount actually received. No reconciliation rule changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');
const standaloneSales = require('../../../domains/payments/utils/standaloneSales');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const salesOn = () => standaloneSales.list({ from: DAY, to: DAY });
const saleOfBooking = (id) => salesOn().filter((sale) => String(sale.key).startsWith(`standalone:${f.visits.saleIdOf(f.row(id))}`));

test('rule 41 — a card payment of the departure SAS is in standaloneSales with the amount received, beside the arrival\'s', async () => {
  f.setNow(`${DAY}T12:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } });
  const [atArrival] = saleOfBooking(id);
  assert.deepEqual([atArrival.totalCents, atArrival.cardCents], [5000, 5000]);
  const done = await f.callPage('commitDeparture', { id, body: { options: [{ articleRef: optionRef(f.beer), quantity: 1 }], payment: { paidAt: DAY, tenders: f.card(650), shortfall: null } } });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  const [sale] = saleOfBooking(id);
  assert.deepEqual([sale.date, sale.totalCents, sale.cardCents, sale.booksCents], [DAY, 5650, 5650, 5650]);
});

test('rule 41 — a cash departure payment counts in the total and in none of the card batch; a « Pas maintenant » departure adds no money', async () => {
  f.setNow(`${DAY}T12:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } });
  await f.callPage('commitDeparture', { id, body: { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] } });
  assert.deepEqual([saleOfBooking(id)[0].totalCents, saleOfBooking(id)[0].cardCents], [5000, 5000], 'a due line is no payment');
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.cash(650), shortfall: null } });
  assert.deepEqual([saleOfBooking(id)[0].totalCents, saleOfBooking(id)[0].cardCents], [5650, 5000]);
});

test('rule 41 — the departure payment is a payment row of the fiche\'s ledger, « Modifier » included, and the buckets read paid', async () => {
  f.setNow(`${DAY}T12:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } });
  await f.callPage('commitDeparture', { id, body: { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }], payment: { paidAt: DAY, tenders: f.card(400), shortfall: null } } });
  const { ledger } = (await f.callPage('getFiche', { id })).body.fiche;
  assert.deepEqual(f.paidRows(ledger).map((p) => [p.amountCents, p.action && p.action.kind]), [[5000, 'modify'], [400, 'modify']]);
  assert.deepEqual(ledger.rows.map((r) => [r.key, r.state]), [['seance', 'paid'], ['end', 'paid']]);
  assert.deepEqual(ledger.remaining, { label: 'Tout est perçu', amount: 0, tone: 'done', settled: true });
});
