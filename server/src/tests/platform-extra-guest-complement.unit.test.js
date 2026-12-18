// Guests added after a platform booking — specs/platforms/platform-extra-guest-complement.md.
// No supplement before the brut; once it is entered, the guests above what the platform billed are
// collected on arrival, shown in the SAS and offerable.

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { splitExtraGuestCount } = require('../domains/pricing/utils/pricing');
const { resolvePlatformPaidGuests } = require('../shared/platformPaidGuests');
const { create: createReservationsModel, __test: { arrivalComplementDetailFromReservation } } = require('../domains/reservations/models/reservationsModel');
const { testDb, insertRow, property, reservation } = require('./testDb');

// Lodgify counts as a direct sale on Solio (specs/plugins/plugins-phase-p-productisation.md): a fresh process
// starts with no direct channel configured.
require('../domains/catalogue/utils/platformNameFormat').setDirectChannels(['lodgify']);

// 2 nights × 300 = 600 ; 2 guests free ; 20 €/guest/night → 40 € per extra guest.
function createPricingDb({ unit = 'per_night' } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite', basePriceIncludedGuests: 2, extraGuestPrice: 20, extraGuestPriceUnit: unit });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 300, minNights: 1 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-03',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

function quote(input, dbOptions) {
  const db = createPricingDb(dbOptions);
  try { return calculateReservationQuote({ ...BASE, db, ...input }); } finally { db.close(); }
}

// ---- §3.1 — no supplement before the brut ----

test('rule 1: a platform reservation without brut counts no supplement', () => {
  const q = quote({ platform: 'Booking', adults: 4 });
  assert.equal(q.extraGuestCount, 0);
  assert.equal(q.extraGuestSurcharge, 0);
  assert.equal(q.finalPrice, 600);
  assert.equal(q.platformPaidGuests, null);
});

test('rule 2: a direct reservation keeps its supplement', () => {
  const q = quote({ platform: 'direct', adults: 4 });
  assert.equal(q.extraGuestSurcharge, 80);
  assert.equal(q.finalPrice, 680);
  assert.equal(q.extraGuestComplementCount, 0);
});

test('rule 2: a Lodgify (own-site) reservation without brut keeps its supplement', () => {
  const q = quote({ platform: 'Lodgify', adults: 4 });
  assert.equal(q.extraGuestSurcharge, 80);
});

test('rule 2bis: a Lodgify reservation with a brut splits like any pinned brut', () => {
  const q = quote({ platform: 'Lodgify', adults: 5, platformGrossAmount: 680, platformPaidGuests: 4 });
  assert.equal(q.extraGuestComplementCount, 1);
  assert.equal(q.finalPrice, 720);
});

// ---- §3.3 — the split ----

test('rule 7: the composition the platform billed stays inside the brut', () => {
  const q = quote({ platform: 'Booking', adults: 4, platformGrossAmount: 680, platformPaidGuests: 4 });
  assert.equal(q.finalPrice, 680);
  assert.equal(q.extraGuestInBrutCount, 2);
  assert.equal(q.extraGuestInBrutSurcharge, 80);
  assert.equal(q.extraGuestComplementCount, 0);
  assert.equal(q.complementAmount, 0);
  assert.equal(q.baseAccommodationAdjustedPrice, 600, 'brut − in-brut supplement');
});

test('rules 8-10: a guest added after the brut is collected on arrival, on top of the brut', () => {
  const q = quote({ platform: 'Booking', adults: 5, platformGrossAmount: 680, platformPaidGuests: 4 });
  assert.equal(q.extraGuestComplementCount, 1);
  assert.equal(q.extraGuestComplementSurcharge, 40);
  assert.equal(q.extraGuestInBrutSurcharge, 80);
  assert.equal(q.baseAccommodationAdjustedPrice, 600, 'only the in-brut part comes out of the brut');
  assert.equal(q.finalPrice, 720, 'brut + the added guest');
  assert.equal(q.complementAmount, 40);
  const line = q.complementDetailLines.find((l) => l.kind === 'extraGuests');
  assert.deepEqual(line, { kind: 'extraGuests', label: 'Voyageurs ajoutés', qty: 1, unitPrice: 40, amount: 40 });
  assert.equal(q.depositAmount + q.balanceAmount, 680, 'the added guest stays out of the pre-arrival split');
});

test('rule 7: paid below the free count → the first guest above the free count is billed', () => {
  const q = quote({ platform: 'Booking', adults: 3, platformGrossAmount: 640, platformPaidGuests: 1 });
  assert.equal(q.extraGuestComplementCount, 1);
  assert.equal(q.extraGuestInBrutCount, 0);
  assert.equal(q.finalPrice, 680);
});

test('rule 7: a baby added changes nothing', () => {
  const q = quote({ platform: 'Booking', adults: 4, babies: 1, platformGrossAmount: 680, platformPaidGuests: 4 });
  assert.equal(q.extraGuestComplementCount, 0);
  assert.equal(q.finalPrice, 680);
});

test('rule 8: per-stay unit splits the same way', () => {
  const q = quote({ platform: 'Booking', adults: 5, platformGrossAmount: 640, platformPaidGuests: 4 }, { unit: 'per_stay' });
  assert.equal(q.extraGuestComplementSurcharge, 20);
  assert.equal(q.extraGuestInBrutSurcharge, 40);
  assert.equal(q.finalPrice, 660);
});

test('rule 11: the line follows the composition down and disappears', () => {
  const up = quote({ platform: 'Booking', adults: 6, platformGrossAmount: 680, platformPaidGuests: 4 });
  assert.equal(up.extraGuestComplementSurcharge, 80);
  const back = quote({ platform: 'Booking', adults: 3, platformGrossAmount: 680, platformPaidGuests: 4 });
  assert.equal(back.extraGuestComplementCount, 0);
  assert.equal(back.finalPrice, 680);
});

test('a pinned brut without paid base keeps today\'s behaviour: everything inside the brut', () => {
  const q = quote({ platform: 'Booking', adults: 5, platformGrossAmount: 720 });
  assert.equal(q.extraGuestComplementCount, 0);
  assert.equal(q.finalPrice, 720);
  assert.equal(q.extraGuestInBrutSurcharge, 120);
});

// ---- §3.4 — offering ----

test('rule 13: « Offrir » hides the added guests only, real price kept', () => {
  const q = quote({ platform: 'Booking', adults: 5, platformGrossAmount: 680, platformPaidGuests: 4, extraGuestSurchargeOffered: true });
  assert.equal(q.extraGuestComplementSurcharge, 0);
  assert.equal(q.extraGuestComplementOriginal, 40);
  assert.equal(q.extraGuestInBrutSurcharge, 80, 'the part the platform billed is never offered');
  assert.equal(q.baseAccommodationAdjustedPrice, 600);
  assert.equal(q.finalPrice, 680);
  assert.equal(q.complementAmount, 0);
});

test('rule 14: an offered line keeps its real price; rule 15: the flag survives a change of composition', () => {
  const q = quote({ platform: 'Booking', adults: 6, platformGrossAmount: 680, platformPaidGuests: 4, extraGuestSurchargeOffered: true });
  assert.equal(q.extraGuestComplementOriginal, 80, 'two added guests, real price recomputed');
  assert.equal(q.extraGuestComplementSurcharge, 0, 'still offered');
  assert.equal(q.finalPrice, 680);
});

test('rule 12: a collected complement is not rewritten by a later change of composition', () => {
  const q = quote({ platform: 'Booking', adults: 6, platformGrossAmount: 680, platformPaidGuests: 4, complementPaid: true, complementAmount: 40 });
  assert.equal(q.complementAmount, 40, 'what was collected stays');
});

test('rule 13: on a direct reservation « Offrir » still hides the whole supplement', () => {
  const q = quote({ platform: 'direct', adults: 4, extraGuestSurchargeOffered: true });
  assert.equal(q.extraGuestSurcharge, 0);
  assert.equal(q.finalPrice, 600);
});

// ---- the pure helpers ----

test('splitExtraGuestCount: guests above max(free, paid) go to the complement', () => {
  assert.deepEqual(splitExtraGuestCount({ persons: 5, includedGuests: 2, paidGuests: 4 }), { complementGuests: 1, inBrutGuests: 2 });
  assert.deepEqual(splitExtraGuestCount({ persons: 3, includedGuests: 2, paidGuests: 1 }), { complementGuests: 1, inBrutGuests: 0 });
  assert.deepEqual(splitExtraGuestCount({ persons: 5, includedGuests: 2, paidGuests: null }), { complementGuests: 0, inBrutGuests: 3 });
});

test('rules 4-6: the paid base is captured with the brut, kept on a correction, cleared with it', () => {
  const body = (extra) => ({ platform: 'Booking', adults: 4, teens: 1, children: 0, babies: 2, ...extra });
  assert.equal(resolvePlatformPaidGuests(null, body({ platformGrossAmount: '' })), null, 'no brut → no base');
  assert.equal(resolvePlatformPaidGuests(null, body({ platformGrossAmount: 600 })), 5, 'captured, babies excluded');
  const stored = { platform: 'Booking', platformGrossAmount: 600, platformPaidGuests: 4 };
  assert.equal(resolvePlatformPaidGuests(stored, body({ platformGrossAmount: 610 })), 4, 'a corrected brut keeps the base');
  assert.equal(resolvePlatformPaidGuests(stored, body({ platformGrossAmount: '' })), null, 'clearing the brut clears it');
  assert.equal(resolvePlatformPaidGuests(stored, { ...body({ platformGrossAmount: 600 }), platform: 'direct' }), null, 'direct clears it');
  const cleared = { platform: 'Booking', platformGrossAmount: null, platformPaidGuests: null };
  assert.equal(resolvePlatformPaidGuests(cleared, body({ platformGrossAmount: 620 })), 5, 're-entered → captured again');
});

test('rule 3: the paid base is server-owned — a value sent by the browser is ignored', () => {
  const sent = { platform: 'Booking', adults: 4, teens: 0, children: 0, platformGrossAmount: 600, platformPaidGuests: 9 };
  assert.equal(resolvePlatformPaidGuests(null, sent), 4);
});

// ---- §3.5 — the stored line: SAS recap and commit ----

function makeModelDb() {
  const db = testDb();
  property(db, { id: 7, defaultCautionAmount: 0 });
  reservation(db, { id: 1, propertyId: 7, platform: 'Booking', adults: 5, complementAmount: 40, platformPaidGuests: 4, extraGuestComplementSurcharge: 40, extraGuestComplementCount: 1 });
  return db;
}

test('rule 17 + rule 19: the arrival complement detail (SAS, J-2 email, checkout) itemises the added guests with an offer ref', () => {
  const db = makeModelDb();
  const r = db.prepare('SELECT * FROM reservations WHERE id = 1').get();
  const { detail } = arrivalComplementDetailFromReservation({ ...r, options: [], resources: [] });
  assert.deepEqual(detail, [{
    kind: 'extraGuests', label: 'Voyageurs ajoutés', qty: 1, unitPrice: 40, amount: 40, ref: { kind: 'extraGuests', id: 0 },
  }]);
  db.close();
});

test('rule 17: offering the added guests from the arrival SAS zeroes them, undoing bills them back', () => {
  const db = makeModelDb();
  const model = createReservationsModel(db);
  const row = () => db.prepare('SELECT complementAmount, extraGuestSurchargeOffered, extraGuestComplementSurcharge FROM reservations WHERE id = 1').get();
  model.commitArrivalSas(1, { offeredExtras: [{ kind: 'extraGuests', id: 0 }] });
  assert.deepEqual(row(), { complementAmount: 0, extraGuestSurchargeOffered: 1, extraGuestComplementSurcharge: 40 });
  const r = db.prepare('SELECT * FROM reservations WHERE id = 1').get();
  const { detail } = arrivalComplementDetailFromReservation({ ...r, options: [], resources: [] }, { includeOffered: true });
  assert.equal(detail[0].offered, 1);
  assert.equal(detail[0].originalAmount, 40);
  model.commitArrivalSas(1, { offeredExtras: [] });
  assert.deepEqual(row(), { complementAmount: 40, extraGuestSurchargeOffered: 0, extraGuestComplementSurcharge: 40 });
  db.close();
});

test('rule 18: at check-out the unpaid added guests are recalled and can still be offered', () => {
  const db = makeModelDb();
  const model = createReservationsModel(db);
  model.commitDepartureSas(1, { endOfStayComplementDetail: [], offeredArrivalExtras: [{ kind: 'extraGuests', id: 0 }] });
  const row = db.prepare('SELECT complementAmount, extraGuestSurchargeOffered FROM reservations WHERE id = 1').get();
  assert.deepEqual(row, { complementAmount: 0, extraGuestSurchargeOffered: 1 });
  db.close();
});
