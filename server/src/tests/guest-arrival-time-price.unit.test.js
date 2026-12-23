// specs/plugins/plugins-phase-1-sdk.md rule 64
// specs/guest-app/guest-app-arrival-time.md rules 11-14, 16-18 — the surcharge of an hour, quoted and written by `arrivalTimeChange` on the stored stay.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row, earlyLine } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { quoteStoredReservation } = require('../domains/reservations/utils/storedReservationQuote');
const { wallClockToDate } = require('../domains/reservations/utils/stayWindow');

const { earlyId } = seed();
const now = new Date();
const snapshotOf = (id) => JSON.stringify({ r: row(id), l: db.prepare('SELECT * FROM reservation_options WHERE reservationId = ?').all(id), h: db.prepare('SELECT COUNT(*) AS n FROM reservation_history WHERE reservationId = ?').get(id) });

test('the engine bills the early option on the earlier of the hour and the due hour; the hour stays the real one', () => {
  const id = stay();
  db.prepare("UPDATE reservations SET checkInTime = '18:00', earlyArrivalDueTime = '14:00' WHERE id = ?").run(id);
  const quote = quoteStoredReservation(db, row(id));
  const line = quote.optionLines.find((l) => Number(l.optionId) === earlyId);
  assert.equal(line.totalPrice, 40, '14:00 is two sixths of a 120 night');
  assert.equal(row(id).checkInTime, '18:00');
  db.prepare("UPDATE reservations SET checkInTime = '13:00', earlyArrivalDueTime = '14:00' WHERE id = ?").run(id);
  assert.equal(quoteStoredReservation(db, row(id)).optionLines.find((l) => Number(l.optionId) === earlyId).totalPrice, 60, 'the earlier hour wins');
});

test('rule 11 — a quote writes nothing and answers the engine\'s surcharge of the stored stay', () => {
  const id = stay();
  const before = snapshotOf(id);
  const quoted = atc.quote(id, { time: '14:00', now });
  assert.deepEqual([quoted.status, quoted.totalCents, quoted.collectAt], [200, 4000, 'arrival']);
  assert.equal(snapshotOf(id), before);
  assert.equal(atc.quote(id, { time: '18:00', now }).totalCents, 0, 'a later hour of the included range is free');
});

test('rules 12, 14 — on the note: hour, line in the arrival complement and history in one write', () => {
  const id = stay();
  const quoted = atc.quote(id, { time: '14:00', now });
  const done = atc.apply(id, { time: '14:00', payment: 'note', acceptedTotalCents: quoted.totalCents, now });
  assert.deepEqual([done.status, done.changed, done.totalCents], [200, true, 4000], JSON.stringify(done));
  const stored = row(id);
  assert.deepEqual([stored.checkInTime, stored.finalPrice, stored.complementAmount, stored.earlyArrivalDueTime], ['14:00', 400, 40, null]);
  const line = earlyLine(id, earlyId);
  assert.deepEqual([line.inComplement, line.totalPrice, line.source, line.collectAt], [1, 40, 'shop', 'arrival']);
  const history = db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ?').all(id).map((h) => h.changedFields).join('|');
  assert.match(history, /Heure arrivée/);
  assert.match(history, /Client — Mon séjour/);
});

test('rule 14 — a platform stay takes the surcharge in its arrival complement alike', () => {
  const id = stay({ platform: 'Autre plateforme' });
  const done = atc.apply(id, { time: '15:00', payment: 'note', now });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(earlyLine(id, earlyId).inComplement, 1);
  assert.equal(row(id).checkInTime, '15:00');
});

test('rule 12 — a change with nothing to pay is written at once; a surcharge with payment « none » is refused and nothing is written', () => {
  const id = stay();
  const free = atc.apply(id, { time: '19:00', payment: 'none', now });
  assert.deepEqual([free.status, free.totalCents, row(id).checkInTime], [200, 0, '19:00']);
  const before = snapshotOf(id);
  const refused = atc.apply(id, { time: '14:00', payment: 'none', now });
  assert.deepEqual([refused.status, refused.body.code], [409, 'PAYMENT_REQUIRED']);
  assert.equal(snapshotOf(id), before);
});

test('rule 18 — a quote whose amount moved is refused with the amount of today, nothing written', () => {
  const id = stay();
  const before = snapshotOf(id);
  const refused = atc.apply(id, { time: '14:00', payment: 'note', acceptedTotalCents: 3000, now });
  assert.deepEqual([refused.status, refused.body.code, refused.body.totalCents], [409, 'PRICE_CHANGED', 4000]);
  assert.equal(snapshotOf(id), before);
});

test('rule 16 — earlier: only the difference is charged', () => {
  const id = stay();
  atc.apply(id, { time: '14:00', payment: 'note', now });
  const quoted = atc.quote(id, { time: '13:00', now });
  assert.equal(quoted.totalCents, 2000);
  const done = atc.apply(id, { time: '13:00', payment: 'note', acceptedTotalCents: 2000, now });
  assert.equal(done.status, 200);
  assert.equal(row(id).complementAmount, 60);
  assert.equal(earlyLine(id, earlyId).totalPrice, 60);
});

test('rule 16 — on the note, a later hour lowers the line, then removes it, until the day before the arrival', () => {
  const id = stay();
  atc.apply(id, { time: '12:00', payment: 'note', now });
  assert.equal(row(id).complementAmount, 80);
  const lowered = atc.apply(id, { time: '14:00', payment: 'none', now });
  assert.deepEqual([lowered.status, lowered.totalCents, row(id).complementAmount, row(id).earlyArrivalDueTime], [200, -4000, 40, '14:00'], JSON.stringify(lowered));
  const removed = atc.apply(id, { time: '17:00', payment: 'none', now });
  assert.equal(removed.status, 200, JSON.stringify(removed));
  assert.equal(earlyLine(id, earlyId), undefined);
  assert.equal(row(id).complementAmount, 0);
});

test('rule 16 — from the arrival day 00:00 the unpaid surcharge on the note stays due under a later hour', () => {
  const id = stay();
  atc.apply(id, { time: '14:00', payment: 'note', now });
  const day = wallClockToDate(row(id).startDate, '08:00');
  const later = atc.apply(id, { time: '18:00', payment: 'none', now: day });
  assert.equal(later.status, 200, JSON.stringify(later));
  assert.deepEqual([row(id).checkInTime, row(id).earlyArrivalDueTime, row(id).complementAmount], ['18:00', '14:00', 40]);
  assert.equal(earlyLine(id, earlyId).totalPrice, 40, 'the line stays');
});

test('rule 17 — a complement typed by hand refuses a paid change, and a free one still goes', () => {
  const id = stay();
  db.prepare('UPDATE reservations SET complementAmountOverride = 10 WHERE id = ?').run(id);
  const refused = atc.apply(id, { time: '14:00', payment: 'note', now });
  assert.deepEqual([refused.status, refused.body.code], [409, 'COMPLEMENT_OVERRIDDEN']);
  assert.equal(atc.apply(id, { time: '18:00', payment: 'none', now }).status, 200);
});

test('refusals — arrival validated, an hour that is not listed', () => {
  const id = stay();
  const refused = atc.apply(id, { time: '09:00', payment: 'note', now });
  assert.deepEqual([refused.status, refused.body.code], [409, 'TIME_UNAVAILABLE']);
  assert.equal(atc.apply(id, { time: '20:30', payment: 'none', now }).body.code, 'TIME_UNAVAILABLE', 'after the latest arrival');
  db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(id);
  const done = atc.apply(id, { time: '18:00', payment: 'none', now });
  assert.deepEqual([done.status, done.body.code], [409, 'ARRIVAL_DONE']);
  assert.equal(atc.times(id, now).closed, 'ARRIVAL_DONE');
});

test('rule 12 — the same hour as the fiche writes nothing', () => {
  const id = stay();
  const before = snapshotOf(id);
  const same = atc.apply(id, { time: '16:00', payment: 'none', now });
  assert.deepEqual([same.status, same.changed], [200, false]);
  assert.equal(snapshotOf(id), before);
});

test('rule 14 — extra lines (the evening difference) are priced and written in the same transaction', () => {
  const id = stay();
  const quoted = atc.quote(id, { time: '14:00', requests: [{ articleRef: 'custom', label: 'Supplément soirée', amount: 12 }], now });
  assert.equal(quoted.totalCents, 5200);
  const done = atc.apply(id, { time: '14:00', payment: 'note', acceptedTotalCents: 5200, requests: [{ articleRef: 'custom', label: 'Supplément soirée', amount: 12 }], now });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(row(id).complementAmount, 52);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_custom_options WHERE reservationId = ?').get(id).n, 1);
});
