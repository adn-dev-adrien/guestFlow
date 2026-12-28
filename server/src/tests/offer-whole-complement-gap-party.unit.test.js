/**
 * specs/sas/offer-whole-complement.md §3.5 (rules 15-17) — a stay that records no sold party: the complement's gap lines name the people to remove.
 * Reference case, reservation 202611001: direct, 2 nights, 10 guests included, extra guest 25 € a night, tourist tax 1,20 € per adult and night,
 * 8 adults + 2 children paid with the solde (towel linen 10 units), then a 9th adult and a 11th linen unit: complement 50 + 8 + 2,40 = 60,40 €.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, createStay, seed, mark, inDays,
} = require('./ledgerFixture');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');
const { restoredPartyOf, releasedExtraUnitsOf } = require('../domains/reservations/utils/addedGuestsOffer');
const { todayIso } = require('../shared/localDate');

const LINEN = 70;
const TODAY = todayIso();

seed();
db.prepare("UPDATE properties SET maxGuests = 14, basePriceIncludedGuests = 10, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night' WHERE id = 1").run();
db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (?, 'Linge de toilette', 'per_person', 8)").run(LINEN);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(LINEN);

const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const optionOf = (id) => db.prepare('SELECT billedUnits, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, LINEN);

function save(id, edit) {
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true };
  edit(body);
  const result = controller.performUpdate(String(id), body, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
}

// The stay as it stood before the hand fix: paid for 8 adults + 2 children, a 9th adult and a linen unit added afterwards.
let slot = 0;
function stay({ adults = 8, children = 2, raise = { adults: 9 } } = {}) {
  slot += 1;
  const start = 300 + 5 * slot;
  const id = createStay({
    startDate: inDays(start), endDate: inDays(start + 2), adults, children,
    options: [{ optionId: LINEN, quantity: 1 }], selectedOptions: [{ optionId: LINEN, quantity: 1 }],
  });
  assert.equal(mark(id, { depositPaid: true, depositPaidDate: TODAY }).statusCode, 200);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: TODAY }).statusCode, 200);
  save(id, (body) => { body.adults = raise.adults; });
  return id;
}
const gapLines = (id, input = {}) => model.planArrivalSas(id, input).lines.filter((l) => String(l.key || '').startsWith('gap:') || l.addedGuests || l.kind === 'gapTax');

test('the reference stay: 50 + 8 + 2,40 of gap, the tax line offerable with the people', () => {
  const id = stay();
  assert.equal(rowOf(id).complementAmount, 60.4);
  assert.equal(rowOf(id).touristTaxSoldAdults, null, 'a direct stay records no sold party');
  const lines = Object.fromEntries(gapLines(id).map((l) => [l.label, l]));
  assert.deepEqual([lines['Voyageur supplémentaire'].addedGuests, lines['Complément de taxe de séjour'].offerable, lines['Complément de taxe de séjour'].addedGuests], [true, true, true]);
  assert.equal(lines['Linge de toilette'].offerable, true);
  assert.equal(restoredPartyOf({ ...rowOf(id), complementGapBasis: model.getByIdWithDetails(id).complementGapBasis }).removedAdults, 1);
});

test('« Tout offrir » on the fiche save removes the 9th adult and the unit it raised', () => {
  const id = stay();
  save(id, (body) => { body.removeAddedGuests = true; body.complementOfferedGaps = []; });
  const row = rowOf(id);
  assert.deepEqual([row.adults, row.children], [8, 2]);
  assert.deepEqual(optionOf(id), { billedUnits: 10, totalPrice: 80 });
  assert.equal(row.touristTaxTotal, 19.2);
  assert.equal(row.complementAmount, 0);
});

test('the arrival and the departure SAS commits do the same', () => {
  for (const commit of ['commitArrivalSas', 'commitDepartureSas']) {
    const id = stay();
    model[commit](id, { removeAddedGuests: true, offeredGapKeys: [] });
    assert.equal(rowOf(id).adults, 8, commit);
    assert.deepEqual(optionOf(id), { billedUnits: 10, totalPrice: 80 }, commit);
    assert.equal(rowOf(id).complementAmount, 0, commit);
    assert.equal(rowOf(id).touristTaxTotal, 19.2, commit);
    const history = db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ?').all(id).map((h) => h.changedFields).join('|');
    assert.match(history, /1 adulte retiré de la réservation/, commit);
  }
});

test('a started stay accepts exactly those units', () => {
  const id = stay();
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-2), inDays(0), id);
  save(id, (body) => { body.removeAddedGuests = true; body.complementOfferedGaps = []; });
  assert.equal(rowOf(id).adults, 8);
  assert.deepEqual(optionOf(id), { billedUnits: 10, totalPrice: 80 });
});

test('a started stay still refuses any other reduction of the linen', () => {
  const id = stay();
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-2), inDays(0), id);
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true, adults: 8, children: 1 };
  const result = controller.performUpdate(String(id), body, {});
  assert.equal(result.status, 400);
});

test('a past stay, departure SAS: the complement still unpaid, the added person leaves', () => {
  const id = stay();
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-6), inDays(-4), id);
  model.commitDepartureSas(id, { removeAddedGuests: true, offeredGapKeys: [] });
  assert.equal(rowOf(id).adults, 8);
  assert.deepEqual(optionOf(id), { billedUnits: 10, totalPrice: 80 });
  assert.equal(rowOf(id).complementAmount, 0);
});

test('a tax gap of 1,5 adult stays not offerable', () => {
  const id = stay();
  db.prepare('UPDATE reservations SET touristTaxTotal = touristTaxTotal - 0.6 WHERE id = ?').run(id);
  const tax = model.planArrivalSas(id, {}).lines.find((l) => l.label === 'Complément de taxe de séjour');
  assert.notEqual(tax.offerable, true);
  assert.equal(restoredPartyOf({ ...rowOf(id), complementGapBasis: model.getByIdWithDetails(id).complementGapBasis }), null);
});

const PER_ADULT_NIGHT = JSON.stringify({ figures: { touristTaxBreakdown: { touristTaxMode: 'per_day_per_person' } } });
// 5 adults + 2 children on 2 nights at 1,20 €: the solde paid the tax of 4 adults (960), the gap names 1 adult and 2 extra guests.
const pureBasis = (over = {}) => ({
  nights: 2, tax: { currentCents: 1200, contribCents: 960, rateCents: 120 }, extraGuest: { count: 3, unitCents: 2500 }, parts: { accommodationCents: 10000, items: [] }, ...over,
});
const pureRow = (over = {}) => ({ adults: 5, teens: 0, children: 2, storedTouristTax: PER_ADULT_NIGHT, complementGapBasis: pureBasis(), ...over });

test('pure — the gap names 1 adult and 2 occupants: one adult and one child leave; a recorded sold party wins', () => {
  const r = restoredPartyOf(pureRow());
  assert.deepEqual([r.adults, r.children, r.removedAdults, r.removedOthers], [4, 1, 1, 1]);
  const sold = restoredPartyOf(pureRow({ touristTaxSoldAdults: 3, touristTaxSoldOccupants: 5 }));
  assert.deepEqual([sold.adults, sold.children], [3, 2]);
});

test('pure — added nights name nobody: 6 adults from 2 to 3 nights, the tax gap is a whole 2 adults yet no extra guest explains the accommodation', () => {
  // Review R1: 6 × 1,20 × 1 night = 720 = 2 × 1,20 × 3 and 4 × 1,20 × 3 = what was paid; the night itself is the accommodation gap.
  const basis = pureBasis({ nights: 3, tax: { currentCents: 2160, contribCents: 1440, rateCents: 120 }, parts: { accommodationCents: 45100, items: [] } });
  assert.equal(restoredPartyOf({ adults: 6, teens: 0, children: 0, storedTouristTax: PER_ADULT_NIGHT, complementGapBasis: basis }), null);
});

test('pure — a rate change names nobody: the paid tax is not the other adults\' tax', () => {
  // 3 adults, 2 nights, 1,00 → 1,50 €: gap 300 = 1 × 1,50 × 2, and 600 paid = 2 × 1,50 × 2 too: only the rate frozen at payment (1,00 €) tells.
  const basis = pureBasis({ tax: { currentCents: 900, contribCents: 600, rateCents: 150 }, parts: { accommodationCents: 0, items: [] } });
  assert.equal(restoredPartyOf({ adults: 3, teens: 0, children: 0, storedTouristTax: PER_ADULT_NIGHT, touristTaxFrozenUnitAmount: 1, complementGapBasis: basis }), null);
});

test('pure — a percentage tax names nobody', () => {
  const percentage = JSON.stringify({ figures: { touristTaxBreakdown: { touristTaxMode: 'percentage' } } });
  assert.equal(restoredPartyOf(pureRow({ storedTouristTax: percentage })), null);
  assert.equal(restoredPartyOf(pureRow({ storedTouristTax: null })), null);
});

test('pure — a per-person-per-night line releases one unit per person and night, a per-stay line none', () => {
  const basis = pureBasis({ parts: { accommodationCents: 10000, items: [
    { key: 'opt:71', cents: 2400, unitPrice: 6 }, { key: 'opt:72', cents: 3000, unitPrice: 30 },
  ] } });
  const row = pureRow({ complementGapBasis: basis, options: [{ optionId: 71, priceType: 'per_person_per_night' }, { optionId: 72, priceType: 'per_stay' }] });
  assert.deepEqual(releasedExtraUnitsOf(row), { 'opt:71': 4 });
  assert.deepEqual(releasedExtraUnitsOf({ ...row, complementPaid: 1 }), {});
});

test('a collected complement opens nothing on a locked stay: the party sent with the removal is refused', () => {
  // Review R3: « removeAddedGuests » used to open the party fields even when the paid complement left the body as sent.
  const id = stay();
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, complementPaid = 1 WHERE id = ?').run(inDays(-6), inDays(-4), id);
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true, adults: 11, babies: 2, removeAddedGuests: true };
  const result = controller.performUpdate(String(id), body, {});
  assert.notEqual(result.status, 200);
  assert.equal(rowOf(id).adults, 9);
});
