// specs/resources/outside-booking-fiche-page.md rule 39 (amended 2026-12-01) — an invoiced visit can still be departed: the departure mark (+ journal line) is written when the commit sells
// nothing and takes no payment, so `departureDue` clears; new lines and a payment are refused up front with BOOKING_INVOICED. The payload tells the screen (`access.departureMark`).
// Review finding: a paid-by-card arrival ticks the invoice by default, and the shared write refusal made the departure impossible forever.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const departure = (id, body) => f.callPage('commitDeparture', { id, body });

async function invoicedArrival() {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await f.call('commit', { id, body: { payment: { paidAt: DAY, tenders: f.card(5000), shortfall: null } } })).code, 200);
  f.db.prepare("UPDATE resource_bookings SET qontoInvoiceId = 'inv', invoiceNumber = 'F-1' WHERE id = ?").run(id);
  return id;
}

test('rule 39 — an invoiced visit is departed with the mark alone: departedAt, the journal line, access.departureMark', async () => {
  const id = await invoicedArrival();
  const read = (await f.callPage('getDeparture', { id })).body.departure;
  assert.deepEqual([read.access.writable, read.access.departureMark], [false, true]);
  const done = await departure(id, {});
  assert.equal(done.code, 200, JSON.stringify(done.body));
  assert.equal(done.body.departure.departure.done, true);
  assert.equal(f.callHourly('getOne', { id }).body.departureSasDone, true);
});

test('rule 39 — an invoiced visit refuses new lines and a payment at the departure: 409 BOOKING_INVOICED, nothing written', async () => {
  const id = await invoicedArrival();
  for (const body of [{ options: [{ articleRef: optionRef(f.beer), quantity: 1 }] }, { payment: { paidAt: DAY, tenders: f.card(100), shortfall: null } }, { stamp: false }]) {
    const refused = await departure(id, body);
    assert.deepEqual([refused.code, refused.body.code], [409, 'BOOKING_INVOICED'], JSON.stringify(body));
  }
  assert.equal(f.callHourly('getOne', { id }).body.departureSasDone, false);
});
