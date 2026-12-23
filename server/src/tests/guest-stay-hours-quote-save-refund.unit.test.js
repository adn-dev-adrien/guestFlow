// specs/guest-app/guest-app-early-late-booking.md rules 10-11, 13-14, 16 — both hours quoted and written together through the fiche’s save, the late departure billed on the hour
// it is due for, a lowering refunded before J-2 and never from J-2, a full night never cancelled by the guest.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row, nearArrival } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { todayIso } = require('../shared/localDate');

seed();
const lateId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
  VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')`).run().lastInsertRowid);
for (let id = 9701; id <= 9704; id += 1) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, lateId);
const now = new Date();
const opening = { departureOpening: '08:00' };
const paid = (amountCents, ref) => ({ amountCents, paidDate: todayIso(), reference: `pay_${ref}`, ref, source: 'guestOrder' });
const lateLine = (id) => db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, lateId);

test('rule 10 — one quote prices both hours, one save writes both on the fiche', () => {
  const id = stay();
  const quoted = atc.quote(id, { time: '14:00', checkOutTime: '12:00', now, ...opening });
  assert.deepEqual([quoted.status, quoted.hours.arrivalCents, quoted.hours.departureCents, quoted.totalCents], [200, 4000, 3429, 7429]);
  const done = atc.apply(id, { time: '14:00', checkOutTime: '12:00', payment: 'note', acceptedTotalCents: 7429, now, ...opening });
  assert.equal(done.status, 200, JSON.stringify(done));
  const stored = row(id);
  assert.deepEqual([stored.checkInTime, stored.checkOutTime, stored.complementAmount], ['14:00', '12:00', 74.29]);
  assert.equal(lateLine(id).totalPrice, 34.29);
});

test('rule 10 — a departure alone leaves the arrival untouched', () => {
  const id = stay();
  const done = atc.apply(id, { time: '16:00', checkOutTime: '09:00', payment: 'none', now, ...opening });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.deepEqual([row(id).checkInTime, row(id).checkOutTime], ['16:00', '09:00']);
});

test('rule 10 — a price that moved since the quote is refused, nothing written', () => {
  const id = stay();
  const refused = atc.apply(id, { time: '14:00', checkOutTime: '12:00', payment: 'note', acceptedTotalCents: 100, now, ...opening });
  assert.equal(refused.status, 409);
  assert.deepEqual([row(id).checkInTime, row(id).checkOutTime], ['16:00', '10:00']);
});

test('rule 16 — paid by card, lowered before J-2: the paid lines go, the refund is owed back through the ledger', () => {
  const id = stay();
  db.prepare('UPDATE reservations SET balancePaid = 1 WHERE id = ?').run(id); // the stay itself is settled: nothing left to credit the card money to
  const done = atc.apply(id, { time: '14:00', checkOutTime: '12:00', payment: 'card', paid: paid(7429, 'a'), acceptedTotalCents: 7429, orderRef: 'order:7', now, ...opening });
  assert.equal(done.status, 200, JSON.stringify(done));
  const lowered = atc.apply(id, { time: '16:00', checkOutTime: '10:00', payment: 'none', now, ...opening });
  assert.equal(lowered.status, 200, JSON.stringify(lowered));
  assert.equal(lowered.refundCents, 7429);
  assert.deepEqual([row(id).checkInTime, row(id).checkOutTime, lateLine(id)], ['16:00', '10:00', undefined]);
  const owed = db.prepare("SELECT SUM(amountCents) AS total FROM refund_obligations WHERE reservationId = ? AND origin = 'lineLowered' AND status = 'open'").get(id);
  assert.equal(owed.total, 7429);
});

test('rule 16 — from J-2 the same lowering refunds nothing: the paid hours stay due', () => {
  const id = stay();
  const near = nearArrival(id);
  atc.apply(id, { time: '14:00', checkOutTime: '12:00', payment: 'card', paid: paid(7429, 'b'), acceptedTotalCents: 7429, orderRef: 'order:8', now: near, ...opening });
  const quoted = atc.quote(id, { time: '16:00', checkOutTime: '10:00', now: near, ...opening });
  assert.deepEqual([quoted.refundable, quoted.totalCents], [false, 0]);
  const lowered = atc.apply(id, { time: '16:00', checkOutTime: '10:00', payment: 'none', now: near, ...opening });
  assert.deepEqual([lowered.status, lowered.refundCents], [200, 0]);
  assert.equal(row(id).earlyArrivalDueTime, '14:00', 'the surcharge stays billed on the hour paid for');
  assert.equal(row(id).lateDepartureDueTime, '12:00');
});

test('rule 13 — a full-night arrival is never cancelled by the guest', () => {
  const id = stay({ checkInTime: '10:00' });
  const listing = atc.times(id, now, opening);
  assert.equal(listing.fullNightLocked, true);
  const refused = atc.quote(id, { time: '16:00', now, ...opening });
  assert.deepEqual([refused.status, refused.body && refused.body.code], [409, 'FULL_NIGHT_LOCKED']);
});
