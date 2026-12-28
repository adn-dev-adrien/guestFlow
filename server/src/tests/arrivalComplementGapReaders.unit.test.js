/**
 * specs/sas/arrival-complement-gap-lines.md rules 1-2, 6-9 — every reader of the arrival complement reads the same gap lines.
 * A stay of 2 adults for 3 nights, linen at 8 € a guest, an extra guest at 25 € a night above 2 guests; acompte and solde paid, then a
 * 3rd guest joins: the complement asks the extra guest (75 €), the linen (2 × 8 €) and the tourist tax (3,60 €) — 94,60 €.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, createStay, seed, rowOf, mark, liveQuote,
} = require('./ledgerFixture');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');
const { computeComplementPaidSplit } = require('../domains/reservations/utils/complementPaidSplit');
const { todayIso } = require('../shared/localDate');

const LINEN = 60;
const TODAY = todayIso();

seed();
db.prepare("UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night' WHERE id = 1").run();
db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (?, 'Linge de toilette', 'per_person', 8)").run(LINEN);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(LINEN);

const bodyOf = (id, edit) => {
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true };
  if (edit) edit(body);
  return body;
};
function save(id, edit) {
  const result = controller.performUpdate(String(id), bodyOf(id, edit), {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result;
}

// A stay whose acompte and solde are paid for 2 guests, then raised to 3.
function stayRaisedAfterTheSolde() {
  const id = createStay({ options: [{ optionId: LINEN, quantity: 2 }], selectedOptions: [{ optionId: LINEN, quantity: 2 }] });
  assert.equal(mark(id, { depositPaid: true, depositPaidDate: TODAY }).statusCode, 200);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: TODAY }).statusCode, 200);
  save(id, (body) => { body.adults = 3; });
  return id;
}

const pairs = (lines) => lines.map((l) => [l.kind, l.label, l.detail, l.amount]);
const EXPECTED = [
  ['gapAccommodation', 'Voyageur supplémentaire', '1 × 25 € × 3 nuits', 75],
  ['gapOption', 'Linge de toilette', '2 × 8 €', 16],
  ['gapTax', 'Complément de taxe de séjour', '1,20 € × 1 adulte × 3 nuits', 3.6],
];

test('rule 6 — the stored stay: arrivalComplementDetailFromReservation lists the gap lines, summing to the complement', () => {
  const id = stayRaisedAfterTheSolde();
  const reservation = model.getByIdWithDetails(id);
  const detail = model.arrivalComplementDetailOf(reservation);
  assert.equal(detail.amount, 94.6);
  assert.deepEqual(pairs(detail.detail), EXPECTED);
  assert.equal(Math.round(detail.detail.reduce((sum, l) => sum + l.amount, 0) * 100), 9460);
});

test('rule 6 — the engine\'s live detail gives the same lines as the stored reader', async () => {
  const id = stayRaisedAfterTheSolde();
  const stored = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  const quote = await liveQuote(id, { adults: 3, selectedOptions: [{ optionId: LINEN, quantity: 2 }] });
  assert.equal(quote.complementAmount, 94.6);
  assert.deepEqual(pairs(quote.complementDetailLines), EXPECTED);
  assert.deepEqual(quote.complementDetailLines.map((l) => [l.kind, l.amount]), stored.map((l) => [l.kind, l.amount]));
});

test('rule 6 — the sale detail splits its « Complément d\'arrivée » adjustment into the same lines', () => {
  const id = stayRaisedAfterTheSolde();
  const { arrivalComplementDetailOf, saleDetailOf } = require('../domains/reservations/utils/extraSale');
  const lines = arrivalComplementDetailOf(id).detail;
  assert.deepEqual(pairs(lines), EXPECTED);
  const sale = saleDetailOf(id);
  assert.deepEqual(sale.arrivalGapLines.map((line) => [line.label, line.totalCents]), [['Voyageur supplémentaire', 7500], ['Linge de toilette', 1600], ['Complément de taxe de séjour', 360]]);
  assert.equal(sale.buckets.arrival, 9460);
  assert.equal(sale.lines.some((line) => line.kind === 'adjustment'), false, 'the plan lines already carry this money: no line is added to the list');
});

test('rule 6 — the arrival SAS lists the gap lines in the existing group; the tax the added person explains is offerable with them (offer-whole-complement rules 1, 16)', () => {
  const id = stayRaisedAfterTheSolde();
  const plan = model.planArrivalSas(id, {});
  const gap = plan.lines.filter((line) => line.group === 'existing' && String(line.key || 'gap:').startsWith('gap:') && line.label !== 'Taxe de séjour');
  assert.deepEqual(gap.map((line) => [line.label, line.detail, line.real, line.key, line.offerable, line.offered]), [
    ['Voyageur supplémentaire', '1 × 25 € × 3 nuits', 75, 'gap:accommodation', true, false],
    ['Linge de toilette', '2 × 8 €', 16, `gap:${gap[1].key.slice(4)}`, true, false],
    ['Complément de taxe de séjour', '1,20 € × 1 adulte × 3 nuits', 3.6, 'gap:tax', true, false],
  ]);
  assert.equal(plan.existingTotal, 94.6);
});

test('rule 6 — the J-2 e-mail names the gap lines, in French and in English', () => {
  const id = stayRaisedAfterTheSolde();
  const reservation = model.getByIdWithDetails(id);
  const arrivalComplementDetail = model.arrivalComplementDetailOf(reservation);
  const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
  const input = {
    reservation, client: { firstName: 'Camille', lastName: 'Registre' }, property: { name: 'Gîte', defaultCheckIn: '15:00', defaultCheckOut: '10:00' },
    options: reservation.options, settings: {}, arrivalComplementDetail,
  };
  const fr = buildContext({ ...input, lang: 'fr' }).vars.complementNotice;
  assert.match(fr, /- Voyageur supplémentaire : 1 × 25 € × 3 nuits = 75 €/);
  assert.match(fr, /- Linge de toilette : 2 × 8 € = 16 €/);
  assert.match(fr, /- Complément de taxe de séjour : 1,20 € × 1 adulte × 3 nuits = 3,60 €/);
  const en = buildContext({ ...input, lang: 'en' }).vars.complementNotice;
  assert.match(en, /- Additional guest: 1 × 25 € × 3 nights = /);
  assert.match(en, /- Tourist tax supplement: 1\.20 € × 1 adult × 3 nights = /);
});

test('rule 7 — the adjustment floor is the accommodation share plus the tax: the linen may be lowered', () => {
  const id = stayRaisedAfterTheSolde();
  const { complementAdjustment } = model.getByIdWithDetails(id);
  assert.equal(complementAdjustment.floor, 78.6);
  assert.equal(complementAdjustment.accommodation, 75);
  assert.equal(complementAdjustment.tax, 3.6);
  assert.deepEqual(model.complementAdjustmentFloor(id, 94.6), { accommodation: 75, options: 16, resources: 0, tax: 3.6, floor: 78.6 });
});

test('rule 2 — a gap the lines do not reach keeps a « Complément d\'arrivée » line for the rest only', () => {
  const id = stayRaisedAfterTheSolde();
  // The solde was edited down after it was captured: 5 € of the gap belong to no line.
  db.prepare('UPDATE reservations SET complementAmount = complementAmount + 5 WHERE id = ?').run(id);
  const lines = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.deepEqual(lines.map((l) => [l.kind, l.amount]), [['gapAccommodation', 75], ['gapOption', 16], ['gapTax', 3.6], ['remainder', 5]]);
});

test('rule 2 — parts above the gap (a price edited down) leave today\'s single line', () => {
  const id = stayRaisedAfterTheSolde();
  db.prepare('UPDATE reservations SET complementAmount = 50 WHERE id = ?').run(id);
  const lines = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.deepEqual(lines.map((l) => [l.kind, l.amount]), [['remainder', 50]]);
});

test('rules 8-9 — a collected complement is never re-itemised, and the books\' split is what it was', () => {
  const id = stayRaisedAfterTheSolde();
  const before = computeComplementPaidSplit(db, id);
  assert.ok(before, 'the books read the complement line by line');
  assert.equal(before.taxCents + before.accommodationCents + before.optionsCents + before.resourcesCents, 9460);
  assert.deepEqual(before.lines.map((l) => [l.key, l.cents]), [['opt:60', 1600]]);
  assert.equal(before.accommodationCents, 7500);
  assert.equal(before.taxCents, 360);
  assert.equal(mark(id, { complementPaid: true, complementPaidDate: TODAY }).statusCode, 200);
  assert.equal(rowOf(id).complementPaid, 1);
  const detail = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.deepEqual(detail.map((l) => l.kind), ['remainder']);
  assert.equal(model.getByIdWithDetails(id).complementGapBasis, null);
  assert.deepEqual(JSON.parse(rowOf(id).complementPaidSplit), before);
});

test('rule 9 — a stay with nothing captured at payment keeps the single line', () => {
  const id = stayRaisedAfterTheSolde();
  db.prepare('UPDATE reservations SET accommodationAcompteContribTtc = NULL, accommodationSoldeContribTtc = NULL, touristTaxAcompteContribTtc = NULL, touristTaxSoldeContribTtc = NULL WHERE id = ?').run(id);
  db.prepare('UPDATE reservation_options SET acompteContribTtc = NULL, soldeContribTtc = NULL WHERE reservationId = ?').run(id);
  const lines = model.arrivalComplementDetailOf(model.getByIdWithDetails(id)).detail;
  assert.deepEqual(lines.map((l) => l.kind), ['remainder']);
});

test('rule 2 — the sale detail keeps the rest as its own « Complément d\'arrivée » line beside the gap lines', () => {
  const id = stayRaisedAfterTheSolde();
  db.prepare('UPDATE reservations SET complementAmount = complementAmount + 5 WHERE id = ?').run(id);
  const { arrivalComplementDetailOf } = require('../domains/reservations/utils/extraSale');
  const lines = arrivalComplementDetailOf(id).detail;
  assert.deepEqual(lines.map((l) => [l.kind, l.amount]), [['gapAccommodation', 75], ['gapOption', 16], ['gapTax', 3.6], ['remainder', 5]]);
});

test('rule 7 — an adjusted complement keeps the postes of its auto amount: the cut falls on the prestations, the floor stays', () => {
  const id = stayRaisedAfterTheSolde();
  save(id, (body) => { body.complementAmountOverride = 90; });
  const reservation = model.getByIdWithDetails(id);
  assert.equal(reservation.complementAmount, 90);
  assert.deepEqual(JSON.parse(rowOf(id).complementAllocation), { accommodation: 75, options: 11.4, resources: 0, tax: 3.6, auto: 94.6 });
  assert.equal(reservation.complementAdjustment.floor, 78.6);
  assert.equal(reservation.complementAdjustment.tax, 3.6);
  assert.equal(model.complementAdjustmentFloor(id, 94.6).floor, 78.6);
});

test('rule 6 — the complement deferred to check-out keeps the gap lines and their arithmetic', () => {
  const id = stayRaisedAfterTheSolde();
  db.prepare('UPDATE reservations SET complementDeferredToCheckout = 1 WHERE id = ?').run(id);
  const merged = model.getByIdWithDetails(id).checkoutComplement;
  assert.equal(merged.deferred, true);
  assert.deepEqual(merged.lines.filter((l) => l.origin === 'arrival').map((l) => [l.label, l.detail, l.amount]), EXPECTED.map(([, label, detail, amount]) => [label, detail, amount]));
});
