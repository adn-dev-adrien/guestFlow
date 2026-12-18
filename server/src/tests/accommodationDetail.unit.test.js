/**
 * specs/payments/reservation-payment-ledger.md rule 78 — the accommodation detail adds up: nights, then the extra-guest surcharge saved
 * inside « Prix hébergement » (stored mode), then the server's own total.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, controller, createStay, seed, liveQuote, respond, ADMIN } = require('./ledgerFixture');
const { accommodationDetailOf } = require('../domains/pricing/utils/accommodationDetail');

const NIGHTS = [
  { date: '2026-12-24', nightNumber: 1, seasonLabel: 'Noël', price: 972 }, // date-literal-ok: a label is a pure function of its date
  { date: '2026-12-25', nightNumber: 2, seasonLabel: 'Noël', price: 451 }, // date-literal-ok: a label is a pure function of its date
];

test('nights only: labelled « Nuit N · jeu. 24/12 · Noël », total = Σ', () => {
  const { lines, total } = accommodationDetailOf({ nights: NIGHTS });
  assert.deepEqual(lines.map((l) => [l.kind, l.label, l.amount]), [
    ['night', 'Nuit 1 · jeu. 24/12 · Noël', 972],
    ['night', 'Nuit 2 · ven. 25/12 · Noël', 451],
  ]);
  assert.equal(total, 1423);
});

test('the season is omitted when absent', () => {
  // date-literal-ok: a label is a pure function of its date
  assert.equal(accommodationDetailOf({ nights: [{ date: '2026-12-24', price: 10 }] }).lines[0].label, 'Nuit 1 · jeu. 24/12');
});

test('stored mode: the surcharge inside the accommodation is a line, with its facts, and the total is the price shown', () => {
  const { lines, total } = accommodationDetailOf({ nights: NIGHTS, shown: 1473, extraGuest: { count: 1, unitCents: 2500 } });
  assert.deepEqual(lines[2], { kind: 'extraGuests', label: 'Voyageur supplémentaire', detail: '1 × 25 € × 2 nuits', amount: 50 });
  assert.equal(total, 1473);
});

test('two extra guests: plural label and their arithmetic', () => {
  const two = accommodationDetailOf({ nights: NIGHTS, shown: 1523, extraGuest: { count: 2, unitCents: 2500 } });
  assert.equal(two.lines[2].label, 'Voyageurs supplémentaires');
  assert.equal(two.lines[2].detail, '2 × 25 € × 2 nuits');
  assert.equal(two.total, 1523);
});

test('a gap the tariff does not explain is never named an extra guest: « Ajustement du prix », the total stays the price shown', () => {
  const above = accommodationDetailOf({ nights: NIGHTS, shown: 1600, extraGuest: null });
  assert.deepEqual(above.lines.slice(2), [{ kind: 'adjustment', label: 'Ajustement du prix', amount: 177 }]);
  assert.equal(above.total, 1600);
  const below = accommodationDetailOf({ nights: NIGHTS, shown: 1300 });
  assert.deepEqual(below.lines.slice(2), [{ kind: 'adjustment', label: 'Ajustement du prix', amount: -123 }]);
  assert.equal(below.total, 1300);
  const both = accommodationDetailOf({ nights: NIGHTS, shown: 1500, extraGuest: { count: 1, unitCents: 2500 } });
  assert.deepEqual(both.lines.slice(2).map((l) => [l.kind, l.amount]), [['extraGuests', 50], ['adjustment', 27]]);
  const tooSmall = accommodationDetailOf({ nights: NIGHTS, shown: 1440, extraGuest: { count: 1, unitCents: 2500 } });
  assert.deepEqual(tooSmall.lines.slice(2).map((l) => [l.kind, l.amount]), [['adjustment', 17]]);
});

test('no night: no line, no total', () => {
  assert.deepEqual(accommodationDetailOf({ nights: [], shown: 100 }), { lines: [], total: 0 });
});

test('a real stay with an extra guest: stored summary adds up to « Prix hébergement », the live quote lists nights only', async () => {
  seed();
  db.prepare("UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night' WHERE id = 1").run();
  const id = createStay({ adults: 3 });
  const res = respond();
  controller.getById({ params: { id }, query: {}, user: ADMIN }, res);
  const summary = res.body.storedSummary;
  const detail = summary.accommodationDetail;
  assert.equal(detail.lines.at(-1).kind, 'extraGuests');
  assert.equal(detail.total, summary.accommodation);
  const quote = await liveQuote(id, { adults: 3 });
  assert.ok(quote.accommodationDetail.lines.length > 0);
  assert.ok(quote.accommodationDetail.lines.every((l) => l.kind === 'night'));
  assert.equal(quote.accommodationDetail.total, quote.accommodationAdjustedPrice);

  const negotiated = await liveQuote(id, { adults: 3, customPrice: 100 });
  assert.equal(negotiated.accommodationDetail.total, negotiated.accommodationAdjustedPrice);
  assert.equal(negotiated.accommodationDetail.lines.at(-1).kind, 'adjustment');
});

test('stored nights that do not add up to the saved price: no detail (rule 51)', () => {
  seed();
  const id = createStay({ adults: 2 });
  assert.ok(db.prepare('UPDATE reservation_nights SET price = price + 7 WHERE reservationId = ?').run(id).changes > 0);
  const res = respond();
  controller.getById({ params: { id }, query: {}, user: ADMIN }, res);
  assert.deepEqual(res.body.storedSummary.accommodationDetail, { lines: [], total: 0 });
});
