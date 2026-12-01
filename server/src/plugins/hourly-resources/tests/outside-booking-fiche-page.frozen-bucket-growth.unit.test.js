// specs/resources/outside-booking-fiche-page.md rule 37 (reworded 2026-12-01) — a frozen bucket keeps its frozen total and absorbs the lines later sold into the SAME bucket, as a stay's
// frozen complement does (specs/sas/adjustable-complement-amounts.md); a line sold at another moment lands in that moment's bucket. Review finding: the absorber moved to the newest line and
// the old one went back to its catalogue price, so the bucket grew and the next fiche save failed with LEDGER_AMOUNT_TOO_LOW.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const sale = (id, body) => f.callPage('writeSale', { id, body });
const towel = Number(f.db.prepare('INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES (?, ?, ?, ?, ?)').run('Serviette gel', 10, 'per_stay', 1, 'drinks').lastInsertRowid);
const totals = (page) => Object.fromEntries(page.summary.buckets.map((b) => [b.key, b.totalCents]));

test('rule 37 — an arrival bucket frozen at 4 € keeps 4 € when the arrival is reopened and a line is added to it; the next fiche save succeeds', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } });
  assert.equal((await sale(id, { ledger: { arrival: 400 } })).code, 200);
  const again = await f.call('commit', { id, body: { extras: [f.extra(f.lemonade, 1)] } });
  assert.equal(again.code, 200, JSON.stringify(again.body));
  assert.equal(totals(await fiche(id)).arrival, 400);
  assert.equal((await sale(id, { options: [] })).code, 200, 'a later save does not trip on the bucket');
  assert.equal(totals(await fiche(id)).arrival, 400);
});

test('rule 37 — a line sold at another moment is never absorbed by another bucket\'s freeze', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } });
  await sale(id, { ledger: { arrival: 400 } });
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] })).code, 200);
  assert.deepEqual(totals(await fiche(id)), { seance: 5000, arrival: 400, end: 650 });
});

test('rule 37 — departure: an end bucket frozen at 5 € takes the line sold at the departure; the card payment of 5 € is accepted and the freeze is kept', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } });
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }], ledger: { end: 500 } })).code, 200);
  const quote = await f.callPage('departureQuote', { id, body: { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }] } });
  assert.equal(quote.code, 200);
  assert.equal(quote.body.departure.buckets.find((b) => b.key === 'end').totalCents, 500, 'the quote shows the frozen figure');
  assert.equal(quote.body.departure.collect.endCents, 500);
  const done = await f.callPage('commitDeparture', { id, body: { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }], payment: { paidAt: DAY, tenders: f.card(500), shortfall: null } } });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.departure.buckets.map((b) => [b.key, b.totalCents, b.paidCents]), [['seance', 5000, 5000], ['end', 500, 500]]);
});

test('rule 37 — departure: « Pas maintenant » keeps the freeze (no payment, the departure is stamped, the end bucket stays 5 €)', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } });
  await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }], ledger: { end: 500 } });
  const done = await f.callPage('commitDeparture', { id, body: { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }] } });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  assert.equal(totals(await fiche(id)).end, 500);
});
