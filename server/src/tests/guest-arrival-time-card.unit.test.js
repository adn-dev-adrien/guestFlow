// specs/guest-app/guest-app-arrival-time.md rules 13, 15, 16 — the surcharge paid by card, settled by `extraSale`'s own card settlement; a paid surcharge is never removed.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row, earlyLine } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { todayIso } = require('../shared/localDate');

const { earlyId } = seed();
const { nearArrival } = require('./guestArrivalTimeFixture');
const now = new Date();
const paid = (amountCents, ref = '1') => ({ amountCents, paidDate: todayIso(), reference: `pay_${ref}`, ref, source: 'guestOrder' });
const notesOf = (id) => JSON.parse(db.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(id).midStaySettledNotes || '[]');

test('rule 15 — paid by card: the hour is judged and priced again, written with the surcharge already settled, the due hour set', () => {
  const id = stay();
  const done = atc.apply(id, { time: '14:00', payment: 'card', paid: paid(4000), acceptedTotalCents: 4000, orderRef: 'order:1', now });
  assert.deepEqual([done.status, done.settledCents, done.overpaidCents, done.dueTime], [200, 4000, 0, '14:00'], JSON.stringify(done));
  const stored = row(id);
  assert.deepEqual([stored.checkInTime, stored.earlyArrivalDueTime, stored.complementAmount], ['14:00', '14:00', 0], 'the arrival complement owes nothing for what the card paid');
  assert.equal(notesOf(id)[0].method, 'card');
  assert.equal(earlyLine(id, earlyId).orderRef, 'order:1:1');
});

test('rule 15 — a price that rose beyond the payment is refused, nothing written; a payment above the price leaves the gap owed back', () => {
  const id = stay();
  const rose = atc.apply(id, { time: '12:00', payment: 'card', paid: paid(4000), now });
  assert.deepEqual([rose.status, rose.body.code, rose.body.totalCents], [409, 'PRICE_ROSE', 8000]);
  assert.deepEqual([row(id).checkInTime, earlyLine(id, earlyId)], ['16:00', undefined]);
  const above = atc.apply(id, { time: '15:00', payment: 'card', paid: paid(3000, '2'), now });
  assert.deepEqual([above.status, above.settledCents, above.overpaidCents], [200, 2000, 1000]);
});

test('rule 16 — paid, then a later hour from J-2: the hour follows, the paid surcharge stays and is not billed twice', () => {
  const id = stay();
  const now = nearArrival(id);
  atc.apply(id, { time: '14:00', payment: 'card', paid: paid(4000), now });
  const later = atc.apply(id, { time: '18:00', payment: 'none', now });
  assert.equal(later.status, 200, JSON.stringify(later));
  const stored = row(id);
  assert.deepEqual([stored.checkInTime, stored.earlyArrivalDueTime, stored.complementAmount, stored.finalPrice], ['18:00', '14:00', 0, 400]);
  assert.equal(earlyLine(id, earlyId).totalPrice, 40, 'the line is still there');
  assert.equal(atc.quote(id, { time: '19:00', now }).totalCents, 0);
});

test('rule 16 — paid for 14:00, then earlier on the note: only the difference is owed', () => {
  const id = stay();
  atc.apply(id, { time: '14:00', payment: 'card', paid: paid(4000), now });
  const quoted = atc.quote(id, { time: '13:00', now });
  assert.equal(quoted.totalCents, 2000);
  const done = atc.apply(id, { time: '13:00', payment: 'note', acceptedTotalCents: 2000, now });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.deepEqual([row(id).complementAmount, row(id).checkInTime], [20, '13:00']);
});

test('rule 16 — a surcharge collected in the arrival complement stays under a later hour from J-2', () => {
  const id = stay();
  const now = nearArrival(id);
  atc.apply(id, { time: '14:00', payment: 'note', now });
  db.prepare('UPDATE reservations SET complementPaid = 1 WHERE id = ?').run(id);
  const later = atc.apply(id, { time: '19:00', payment: 'none', now });
  assert.equal(later.status, 200, JSON.stringify(later));
  assert.deepEqual([row(id).earlyArrivalDueTime, earlyLine(id, earlyId).totalPrice, row(id).complementAmount], ['14:00', 40, 40]);
});
