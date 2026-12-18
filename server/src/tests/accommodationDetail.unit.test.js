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
  const { lines, total } = accommodationDetailOf({ nights: NIGHTS, accommodation: 1473, extraGuest: { count: 1, unitCents: 2500 } });
  assert.deepEqual(lines[2], { kind: 'extraGuests', label: 'Voyageur supplémentaire', detail: '1 × 25 € × 2 nuits', amount: 50 });
  assert.equal(total, 1473);
});

test('two extra guests: plural label; facts that do not fit: label alone, amount = accommodation − nights', () => {
  const two = accommodationDetailOf({ nights: NIGHTS, accommodation: 1523, extraGuest: { count: 2, unitCents: 2500 } });
  assert.equal(two.lines[2].label, 'Voyageurs supplémentaires');
  assert.equal(two.lines[2].detail, '2 × 25 € × 2 nuits');
  const odd = accommodationDetailOf({ nights: NIGHTS, accommodation: 1473, extraGuest: null });
  assert.deepEqual(odd.lines[2], { kind: 'extraGuests', label: 'Voyageur supplémentaire', amount: 50 });
  assert.equal(odd.total, 1473);
});

test('no night: no line, no total', () => {
  assert.deepEqual(accommodationDetailOf({ nights: [], accommodation: 100 }), { lines: [], total: 0 });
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
  assert.equal(quote.accommodationDetail.total, quote.totalPrice);
});
