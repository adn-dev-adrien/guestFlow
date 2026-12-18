/**
 * specs/devis/devis-offered-resource-parity.md — a resource marked « offert » must be worth 0 € everywhere.
 *
 * Operator report (2026-08-17): a devis with an offered bain nordique printed its price, did NOT say
 * « Offert », and the amount was deducted from the accommodation row (300 € stay printed 250 €).
 * Root cause: `insertResourceLine` stored `rr.totalPrice || unitPrice * qty`, so the engine's
 * legitimate `totalPrice = 0` was read as « no total » and the resource was re-billed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { buildModel: buildBookingLines } = require('../domains/reservations/models/bookingLinesModel');
const { isLineOffered } = require('../domains/pricing/utils/devisHelpers');
const { __test: { lineAmounts } } = require('../domains/devis/utils/devisPdf');
const { testDb, insertRow, settings, property, client, reservation } = require('./testDb');

const HOT_TUB = 2; // « Bain nordique », 50 € per stay

function freshModel() {
  const db = testDb();
  settings(db, { quoteValidityDays: 30, vatRate: 10 });
  let serial = 0;
  db.generateDevisNumber = () => `D-OFFER-${++serial}`;
  property(db, { id: 1, name: 'Aventura Lodge' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'resources', { id: HOT_TUB, name: 'Bain nordique', quantity: 1, price: 50, priceType: 'per_stay' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return { model: devisModel.buildModel(db), db };
}

// 3 nights × 100 €.
const BASE = {
  propertyId: 1, clientId: 1,
  startDate: '2030-07-10', endDate: '2030-07-13',
  adults: 2, platform: 'direct',
};

const resourceRow = (db, devisId) => db
  .prepare('SELECT resourceId, quantity, unitPrice, billedUnits, totalPrice, offered FROM reservation_resources WHERE reservationId = ?')
  .get(devisId);

// The accommodation row the PDF draws: `finalPrice` minus the extras it BILLS (an offered line
// contributes 0). Same arithmetic as the manual-price branch of the renderer.
const printedAccommodation = (devis) => Math.round((
  Number(devis.finalPrice || 0)
  - (devis.options || []).reduce((s, o) => s + lineAmounts(o).billed, 0)
  - (devis.resources || []).reduce((s, r) => s + lineAmounts(r).billed, 0)
) * 100) / 100;

test('REGRESSION: an offered resource is stored at 0 €, not re-billed at its catalogue price', () => {
  const { model, db } = freshModel();
  const devis = model.create({ ...BASE, selectedResources: [{ resourceId: HOT_TUB, quantity: 1, offered: true }] }).data;

  assert.equal(devis.finalPrice, 300, 'the guest pays the stay only — the bain nordique is a gesture');
  const row = resourceRow(db, devis.id);
  assert.equal(row.offered, 1);
  assert.equal(row.totalPrice, 0, 'the bug stored 50 € here');
  assert.equal(row.unitPrice, 50, 'the real price stays recoverable (offering is lossless)');
});

test('REGRESSION: the offered resource no longer eats into the accommodation row', () => {
  const { model } = freshModel();
  const devis = model.create({ ...BASE, selectedResources: [{ resourceId: HOT_TUB, quantity: 1, offered: true }] }).data;
  assert.equal(printedAccommodation(devis), 300, 'printed 250 € before the fix');
});

test('a billed resource is untouched: full price stored, subtracted from the accommodation row', () => {
  const { model, db } = freshModel();
  const devis = model.create({ ...BASE, selectedResources: [{ resourceId: HOT_TUB, quantity: 1 }] }).data;

  assert.equal(devis.finalPrice, 350);
  assert.equal(resourceRow(db, devis.id).totalPrice, 50);
  assert.equal(printedAccommodation(devis), 300);
});

test('insertResourceLine: no total supplied → still falls back to unitPrice × quantity', () => {
  const db = testDb();
  reservation(db, { id: 1 });
  insertRow(db, 'resources', { id: HOT_TUB, name: 'Bain nordique', quantity: 1, price: 50, priceType: 'per_stay' });
  const lines = buildBookingLines(db);
  lines.insertResourceLine(1, { resourceId: HOT_TUB, billedUnits: 2 }, 30, 2, 'per_unit');
  const row = db.prepare('SELECT totalPrice, offered FROM reservation_resources WHERE reservationId = 1').get();
  assert.equal(row.totalPrice, 60, 'the fallback only covers a caller that supplies no total at all');
  assert.equal(row.offered, 0);
});

test('lineAmounts: a legacy offered row still prints 0 € with its real price struck through', () => {
  // The row the bug wrote: flagged offered, persisted WITH the phantom price. Old devis must print
  // right without waiting for a re-save.
  assert.deepEqual(
    lineAmounts({ offered: 1, totalPrice: 50, originalTotalPrice: 50, unitPrice: 50, billedUnits: 1 }),
    { offered: true, billed: 0, real: 50 },
  );
  // A repaired row: the real price is rebuilt from the unit price.
  assert.deepEqual(
    lineAmounts({ offered: 1, totalPrice: 0, unitPrice: 50, billedUnits: 1 }),
    { offered: true, billed: 0, real: 50 },
  );
  // A billed line is unchanged.
  assert.deepEqual(
    lineAmounts({ offered: 0, totalPrice: 50, originalTotalPrice: 50, unitPrice: 50, billedUnits: 1 }),
    { offered: false, billed: 50, real: 50 },
  );
});

test('isLineOffered: the stored flag wins, the legacy heuristic still applies', () => {
  // A legacy row: flagged offered but persisted WITH the phantom price → must still print « Offert ».
  assert.equal(isLineOffered({ offered: 1, totalPrice: 50, unitPrice: 50, billedUnits: 1 }), true);
  // Quote lines reach the renderer without the column: the historical heuristic keeps them covered.
  assert.equal(isLineOffered({ totalPrice: 0, unitPrice: 50, billedUnits: 1 }), true);
  // A normally-billed line is never a gesture.
  assert.equal(isLineOffered({ offered: 0, totalPrice: 50, unitPrice: 50, billedUnits: 1 }), false);
});


test('recomputeQuote replays the offered resource at 0 € (price lock unchanged)', () => {
  const { model } = freshModel();
  const devis = model.create({ ...BASE, selectedResources: [{ resourceId: HOT_TUB, quantity: 1, offered: true }] }).data;

  const quote = model.recomputeQuote(devis.id);
  assert.equal(quote.finalPrice, devis.finalPrice, 'the PDF total still matches the devis');
  const line = (quote.resourceLines || []).find((l) => Number(l.resourceId) === HOT_TUB);
  assert.equal(line.totalPrice, 0);
  assert.equal(Boolean(line.offered), true);
});
