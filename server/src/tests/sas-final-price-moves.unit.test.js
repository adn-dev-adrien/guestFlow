// specs/sas/arrival-departure-sas.md rule 32 (2026-11-12, verification of the manual trial of 4.0.0) — a SAS run that sells or gives
// stay lines moves the stored `finalPrice` by exactly what its lines bill, so the stored total keeps describing the stored lines
// (the fiche's stored summary derives « Prix hébergement » from it and the refund dialog reuses it).

const test = require('node:test');
const assert = require('node:assert/strict');

const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const { testDb, property, reservation } = require('./testDb');

function makeDb() {
  const db = testDb();
  // specs/payments/caution-live-from-property.md §3 — commitArrivalSas freezes the property's caution on receipt.
  property(db, { id: 7, defaultCautionAmount: 500 });
  reservation(db, { id: 1, propertyId: 7, adults: 2, finalPrice: 647.8, complementAmount: 30 });
  return { db, model: createReservationsModel(db) };
}
const finalPrice = (db) => db.prepare('SELECT finalPrice FROM reservations WHERE id = 1').get().finalPrice;

test('a line sold at check-in raises finalPrice by its amount, a re-run replaces it without drifting', () => {
  const { db, model } = makeDb();
  model.commitArrivalSas(1, { complementItems: [{ label: 'Ménage', amount: 40 }] });
  assert.equal(finalPrice(db), 687.8);
  model.commitArrivalSas(1, { complementItems: [{ label: 'Ménage', amount: 40 }] });
  assert.equal(finalPrice(db), 687.8, 'the same selection again moves nothing');
  model.commitArrivalSas(1, { complementItems: [] });
  assert.equal(finalPrice(db), 647.8, 'removing the line takes it back');
});

test('a commit with no line leaves finalPrice alone', () => {
  const { db, model } = makeDb();
  model.commitArrivalSas(1, { cautionReceived: true });
  assert.equal(finalPrice(db), 647.8);
});

test('a line sold then offered at check-in bills nothing: finalPrice goes back', () => {
  const { db, model } = makeDb();
  model.commitArrivalSas(1, { complementItems: [{ label: 'Ménage', amount: 40 }] });
  model.commitArrivalSas(1, { complementItems: [{ label: 'Ménage', amount: 40, offered: true }] });
  assert.equal(finalPrice(db), 647.8);
});

// The check-out's gifts (offeredArrivalExtras) go through the same two helpers around `applyOfferedComplementExtras`
// (`billedLinesOf` / `moveFinalPriceBy`), read in `commitDepartureSas`.
