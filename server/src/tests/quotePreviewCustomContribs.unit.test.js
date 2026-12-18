/**
 * specs/sas/arrival-complement-gap-lines.md rule 13 — the fiche's preview of a stored stay prices its custom lines with the contributions
 * their rows hold: a custom line paid in the solde is not gap, so the complement is itemised (it was one « Complément d'arrivée » line).
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, createStay, seed, rowOf, mark, liveQuote,
} = require('./ledgerFixture');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');
const { todayIso } = require('../shared/localDate');

const LINEN = 61;
const TODAY = todayIso();
const CUSTOM = { customKey: 'custom_1', description: 'Option chambre supplémentaire', amount: 130, offered: false };

seed();
db.prepare("UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night' WHERE id = 1").run();
db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (?, 'Linge de toilette', 'per_person', 8)").run(LINEN);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(LINEN);

function stayWithCustomPaidInTheSolde() {
  const id = createStay({ customOptions: [CUSTOM] });
  assert.equal(mark(id, { depositPaid: true, depositPaidDate: TODAY }).statusCode, 200);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: TODAY }).statusCode, 200);
  return id;
}

const pairs = (lines) => lines.map((l) => [l.kind, l.label, l.amount]);

test('rule 13 — a stored stay\'s preview carries the custom line\'s contributions: the complement is itemised', async () => {
  const id = stayWithCustomPaidInTheSolde();
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true, adults: 3, selectedOptions: [{ optionId: LINEN, quantity: 1 }], options: [{ optionId: LINEN, quantity: 1 }] };
  const saved = controller.performUpdate(String(id), body, {});
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const quote = await liveQuote(id, { adults: 3, selectedOptions: [{ optionId: LINEN, quantity: 1 }], customOptions: [CUSTOM] });
  assert.ok(Array.isArray(quote.complementDetailLines) && quote.complementDetailLines.length > 1, JSON.stringify(quote.complementDetailLines));
  assert.deepEqual(pairs(quote.complementDetailLines).map((l) => l[0]), ['gapAccommodation', 'gapOption', 'gapTax']);
  const sum = quote.complementDetailLines.reduce((total, l) => total + Math.round(l.amount * 100), 0);
  assert.equal(sum, Math.round(quote.complementAmount * 100));
  assert.equal(rowOf(id).complementAmount, quote.complementAmount);
});

test('rule 13 — a new stay (no reservationId) carries nothing: the posted line stays as typed', async () => {
  const quote = await liveQuote(null, { customOptions: [{ ...CUSTOM, acompteContribTtc: 99 }] });
  assert.equal(quote.error, undefined);
  const custom = quote.optionLines.find((l) => l.isCustom);
  assert.ok(custom);
  assert.equal(custom.totalPrice, 130);
});
