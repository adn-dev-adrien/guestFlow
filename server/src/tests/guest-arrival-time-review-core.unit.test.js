// specs/guest-app/guest-app-arrival-time.md rules 5, 16, 21 — what the first review of the core service found: the fiche's own hour is always confirmable,
// and a card that paid only an evening difference settles no early-arrival surcharge.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');

seed();
const now = new Date();
const EVENING = [{ articleRef: 'custom', label: 'Bain — supplément soirée', amount: 10, quantity: 1 }];

// specs/guest-app/guest-app-arrival-time.md rule 5bis
test('M10 — the fiche\'s hour off the half-hour grid is listed as the current one, no surcharge change, and confirmable', () => {
  const id = stay({ checkInTime: '16:15' });
  const listing = atc.times(id, now);
  const current = listing.times.filter((entry) => entry.current);
  assert.deepEqual(current.map((entry) => [entry.time, entry.state, entry.owedCents]), [['16:15', 'included', 0]]);
  assert.deepEqual(listing.times.map((entry) => entry.time), [...listing.times.map((entry) => entry.time)].sort());
  assert.deepEqual(atc.quote(id, { time: '16:15', now }).totalCents, 0);
  const done = atc.apply(id, { time: '16:15', payment: 'none', now });
  assert.deepEqual([done.status, done.changed], [200, false]);
});

test('M10 — an early hour of the fiche outside the grid is listed as early, owing nothing more', () => {
  const id = stay({ checkInTime: '14:10' });
  const entry = atc.times(id, now).times.find((candidate) => candidate.current);
  assert.deepEqual([entry.time, entry.state, entry.owedCents], ['14:10', 'early', 0]);
});

test('M7 — a card that paid only an evening difference leaves the early arrival due hour alone', () => {
  const id = stay({ checkInTime: '14:00' });
  assert.equal(row(id).earlyArrivalDueTime, null);
  const done = atc.apply(id, {
    time: '14:00', requests: EVENING, payment: 'card', paid: { amountCents: 1000, paidDate: '2026-12-03', ref: '3', source: 'guestOrder' }, orderRef: 'order:3', now, // date-literal-ok: a recorded value or a pure function's input, never compared with today
  });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(row(id).earlyArrivalDueTime, null, 'the early line was not paid: a later hour still lowers it');
  assert.equal(atc.apply(id, { time: '18:00', payment: 'none', now }).status, 200);
  assert.equal(row(id).finalPrice, 370, 'the early line (40) left with the later hour; the 10 € evening line stays');
});

test('M7 — a card that pays the early surcharge keeps its hour due', () => {
  const id = stay({ checkInTime: '16:00' });
  const done = atc.apply(id, { time: '14:00', payment: 'card', paid: { amountCents: 4000, paidDate: '2026-12-03', ref: '4', source: 'guestOrder' }, orderRef: 'order:4', now }); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(row(id).earlyArrivalDueTime, '14:00');
});
