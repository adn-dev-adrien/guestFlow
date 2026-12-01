// specs/resources/outside-booking-fiche-page.md rule 37 — « Montant ajusté » is per bucket, as specs/sas/adjustable-complement-amounts.md: the pencil of a row freezes that row only, the gap is
// absorbed by that row, a line sold later never lands in a frozen bucket (it goes to the bucket of its moment), clearing gives the row back to the engine, paid or not. Replaces the single
// `ledgerAmountCents` freeze (review finding: a later sale was silently absorbed).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const f = require('./ficheFixture');
const { bookingsBuckets } = require('../migrations');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const sale = (id, body) => f.callPage('writeSale', { id, body });
const towel = Number(f.db.prepare('INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES (?, ?, ?, ?, ?)').run('Serviette', 10, 'per_stay', 1, 'drinks').lastInsertRowid);
const totals = (page) => Object.fromEntries(page.summary.buckets.map((b) => [b.key, b.totalCents]));

test('rule 37 — the review scenario: Séance frozen at 80 €, a 10 € towel added at the door lands in « Complément d\'arrivée »; Séance stays 80 €, nothing lowered, no refund asked', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await sale(id, { ledger: { seance: 8000 } })).code, 200);
  assert.equal((await fiche(id)).summary.session.totalCents, 8000, 'the session absorbs the freeze');
  const arrived = await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } });
  assert.equal(arrived.code, 200);
  const page = await fiche(id);
  assert.deepEqual(totals(page), { seance: 8000, arrival: 1000 });
  assert.equal(page.summary.session.totalCents, 8000);
  assert.deepEqual(page.refunds, []);
  assert.deepEqual([page.ledger.rows[0].amountEdit.adjusted, page.ledger.rows[1].amountEdit.adjusted], [true, false]);
});

test('rule 37 — the same, the Séance already paid: the towel is due at the door, the 80 € paid stay 80 €, no refund obligation', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await sale(id, { ledger: { seance: 8000 } });
  assert.equal((await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(8000), shortfall: null } })).code, 200);
  assert.equal((await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } })).code, 200);
  const page = await fiche(id);
  assert.deepEqual(page.ledger.rows.map((r) => [r.key, r.amountCents, r.paidCents, r.remainingCents]), [['seance', 8000, 8000, 0], ['arrival', 1000, 0, 1000]]);
  assert.deepEqual(page.refunds, []);
});

test('rule 37 — a line sold after the arrival from the fiche goes to « fin de séance » and never moves a frozen « Séance » or a frozen arrival', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(towel, 1), f.extra(f.lemonade, 1)] } });
  assert.equal((await sale(id, { ledger: { seance: 6000, arrival: 1000 } })).code, 200);
  let page = await fiche(id);
  assert.deepEqual(totals(page), { seance: 6000, arrival: 1000 });
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.lemonade), quantity: 1 }, { articleRef: optionRef(f.beer), quantity: 2 }] })).code, 200);
  page = await fiche(id);
  assert.deepEqual(totals(page), { seance: 6000, arrival: 1000, end: 1300 });
});

test('rule 37 — a frozen bucket takes its own later lines: a Séance frozen before the arrival absorbs an option added to the booking', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await sale(id, { ledger: { seance: 6000 } });
  await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }] });
  const page = await fiche(id);
  assert.deepEqual([totals(page).seance, page.summary.session.totalCents], [6000, 4700]);
});

test('rule 37 — « Offrir » (patchLine) inside a frozen bucket keeps its total: the session takes the freed amount', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }], ledger: { seance: 6000 } });
  const beerLine = (await fiche(id)).lines.find((line) => line.label === 'Bière locale');
  assert.equal((await f.call('patchLine', { id, lineId: beerLine.id, body: { offered: true } })).code, 200);
  const page = await fiche(id);
  assert.deepEqual([totals(page).seance, page.summary.session.totalCents], [6000, 6000]);
});

test('rule 37 — a freeze below what the bucket\'s other lines leave is refused with its field, nothing written', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(towel, 1), f.extra(f.lemonade, 1)] } });
  const refused = await sale(id, { ledger: { arrival: 500 } });
  assert.deepEqual([refused.code, refused.body.code, refused.body.field], [409, 'LEDGER_AMOUNT_TOO_LOW', 'ledger.arrival']);
  assert.equal(totals(await fiche(id)).arrival, 1400);
});

test('rule 37 — clearing gives the row back to the engine: unpaid, the line returns to its own price', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } });
  await sale(id, { ledger: { seance: 8000, arrival: 400 } });
  assert.deepEqual(totals(await fiche(id)), { seance: 8000, arrival: 400 });
  await sale(id, { ledger: { seance: null, arrival: null } });
  const page = await fiche(id);
  assert.deepEqual(totals(page), { seance: 5000, arrival: 1000 });
  assert.ok(page.ledger.rows.every((r) => r.amountEdit.adjusted === false));
});

test('rule 37 — clearing a paid row owes the difference back: 409 LINE_PAID until the administrator confirms, then the refund is on the document', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await sale(id, { ledger: { seance: 8000 } });
  await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(8000), shortfall: null } });
  const refused = await sale(id, { ledger: { seance: null } });
  assert.deepEqual([refused.code, refused.body.code], [409, 'LINE_PAID']);
  assert.equal(totals(await fiche(id)).seance, 8000, 'a refused write changes nothing');
  const confirmed = await sale(id, { ledger: { seance: null }, confirmRefund: true });
  assert.equal(confirmed.code, 200);
  assert.equal(totals(confirmed.body.fiche).seance, 5000);
  assert.equal(confirmed.body.fiche.totals.refundOwedCents, 3000);
});

test('rule 37 — a freeze on a bucket that has no line is given back to the engine, so a later sale is not frozen by a stale amount', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  await f.call('commit', { id, body: { extras: [f.extra(towel, 1)] } });
  await sale(id, { ledger: { arrival: 1000 } });
  const towelLine = (await fiche(id)).lines.find((line) => line.label === 'Serviette');
  await f.call('patchLine', { id, lineId: towelLine.id, body: { remove: true } });
  assert.deepEqual(totals(await fiche(id)), { seance: 5000 });
  assert.equal(f.row(id).ledgerArrivalCents, null, 'the freeze left with the last line');
});

test('rule 37 — the body is judged: cents, integer, from 0, known buckets only', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  for (const ledger of [{ seance: 1.5 }, { seance: -1 }, { later: 100 }, { seance: '80' }, 'x', null]) {
    const refused = await sale(id, { ledger });
    assert.deepEqual([refused.code, refused.body.code], [400, 'INVALID_PAYLOAD'], JSON.stringify(ledger));
  }
});

test('rule 37 — migration: the old single freeze moves to the Séance bucket, is emptied, and a second run changes nothing', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, ledgerAmountCents INTEGER)');
  db.prepare('INSERT INTO resource_bookings (id, ledgerAmountCents) VALUES (1, 6000), (2, NULL)').run();
  bookingsBuckets(db);
  const read = () => db.prepare('SELECT id, ledgerAmountCents AS old, ledgerSeanceCents AS seance, ledgerArrivalCents AS arrival, ledgerEndCents AS fin, arrivalDeferred, departedAt FROM resource_bookings ORDER BY id').all();
  assert.deepEqual(read(), [
    { id: 1, old: null, seance: 6000, arrival: null, fin: null, arrivalDeferred: 0, departedAt: null },
    { id: 2, old: null, seance: null, arrival: null, fin: null, arrivalDeferred: 0, departedAt: null },
  ]);
  db.prepare('UPDATE resource_bookings SET ledgerSeanceCents = NULL WHERE id = 1').run();
  bookingsBuckets(db);
  assert.equal(read()[0].seance, null, 'a freeze cleared since is not brought back by a later start');
});
