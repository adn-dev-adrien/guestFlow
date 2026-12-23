// specs/guest-app/guest-app-early-late-booking.md rule 16 — a lowering says whether money comes back: the quote's `refundPaid` is true only when a lowered line was paid; hours still on the
// note simply go down, and `noteHours` reads what the app's note still owes.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { todayIso } = require('../shared/localDate');

seed();
const lateId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
  VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')`).run().lastInsertRowid);
for (let id = 9701; id <= 9704; id += 1) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, lateId);
const now = new Date();
const opening = { departureOpening: '08:00' };
const paid = (amountCents, ref) => ({ amountCents, paidDate: todayIso(), reference: `pay_${ref}`, ref, source: 'guestOrder' });

test('hours on the note: lowering them takes them off the note, nothing is refunded', () => {
  const id = stay();
  assert.equal(atc.apply(id, { time: '14:00', checkOutTime: '12:00', payment: 'note', acceptedTotalCents: 7429, now, ...opening }).status, 200);
  assert.deepEqual(atc.noteHours(id), {
    cents: 7429, arrivalTime: '14:00', departureTime: '12:00', defaultCheckIn: '16:00', defaultCheckOut: '10:00',
  });
  const quoted = atc.quote(id, { time: '16:00', checkOutTime: '10:00', now, ...opening });
  assert.deepEqual([quoted.status, quoted.refundable, quoted.refundPaid, quoted.totalCents], [200, true, false, -7429]);
  assert.equal(atc.apply(id, { time: '16:00', checkOutTime: '10:00', payment: 'none', now, ...opening }).refundCents, 0);
  assert.equal(atc.noteHours(id), null);
});

test('hours paid by card: lowering them is a refund, and they are no longer on the note', () => {
  const id = stay();
  db.prepare('UPDATE reservations SET balancePaid = 1 WHERE id = ?').run(id);
  assert.equal(atc.apply(id, { time: '14:00', checkOutTime: '12:00', payment: 'card', paid: paid(7429, 'n1'), acceptedTotalCents: 7429, orderRef: 'order:21', now, ...opening }).status, 200);
  assert.equal(atc.noteHours(id), null);
  const quoted = atc.quote(id, { time: '16:00', checkOutTime: '10:00', now, ...opening });
  assert.deepEqual([quoted.refundable, quoted.refundPaid], [true, true]);
  assert.equal(row(id).checkInTime, '14:00');
});
