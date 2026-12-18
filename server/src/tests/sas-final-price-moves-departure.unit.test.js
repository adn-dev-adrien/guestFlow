// specs/sas/arrival-departure-sas.md rule 32 — the check-out's gifts on a recalled arrival complement (`offeredArrivalExtras`) move the
// stored `finalPrice` like the check-in's: by exactly what the stay's lines stop (or start again) billing.

const test = require('node:test');
const assert = require('node:assert/strict');

const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const { testDb, insertRow, property, option, reservation } = require('./testDb');

function makeDb() {
  const db = testDb();
  // specs/payments/caution-live-from-property.md §3 — commitArrivalSas freezes the property's caution on receipt.
  property(db, { id: 7, defaultCautionAmount: 500 });
  reservation(db, { id: 1, propertyId: 7, adults: 2, finalPrice: 647.8, complementAmount: 80 });
  return { db, model: createReservationsModel(db) };
}
const finalPrice = (db) => db.prepare('SELECT finalPrice FROM reservations WHERE id = 1').get().finalPrice;
// An unpaid arrival complement of 80 € (a 30 € line, a 50 € line), recalled at check-out.
function withLines() {
  const made = makeDb();
  option(made.db, { id: 40, title: 'Bois', price: 30 });
  option(made.db, { id: 41, title: 'Panier', price: 50 });
  // a stored line always carries its lineId (rule 85); the raw seeder leaves it NULL
  insertRow(made.db, 'reservation_options', { reservationId: 1, lineId: 1, optionId: 40, unitPrice: 30, billedUnits: 1, totalPrice: 30, inComplement: 1 });
  insertRow(made.db, 'reservation_options', { reservationId: 1, lineId: 2, optionId: 41, unitPrice: 50, billedUnits: 1, totalPrice: 50, inComplement: 1 });
  return made;
}
const depart = (model, refs) => model.commitDepartureSas(1, { endOfStayComplementDetail: [], offeredArrivalExtras: refs });

test('a line offered at check-out lowers finalPrice by its amount; the same gifts again move nothing', () => {
  const { db, model } = withLines();
  depart(model, [{ kind: 'option', id: 40 }]);
  assert.equal(finalPrice(db), 617.8);
  depart(model, [{ kind: 'option', id: 40 }]);
  assert.equal(finalPrice(db), 617.8, 'a re-run with the same gifts does not drift');
});

test('a gift taken back at a re-run bills the line again: finalPrice goes back', () => {
  const { db, model } = withLines();
  depart(model, [{ kind: 'option', id: 40 }]);
  assert.equal(finalPrice(db), 617.8);
  depart(model, []);
  assert.equal(finalPrice(db), 647.8);
});

test('a collected arrival complement is not recalled: its refs are ignored and finalPrice does not move', () => {
  const { db, model } = withLines();
  db.prepare('UPDATE reservations SET complementPaid = 1 WHERE id = 1').run();
  depart(model, [{ kind: 'option', id: 40 }]);
  assert.equal(finalPrice(db), 647.8);
});

test('the added guests offered at check-out lower finalPrice by their surcharge', () => {
  const { db, model } = makeDb();
  db.prepare("UPDATE reservations SET platform = 'Booking', adults = 3, platformPaidGuests = 2, extraGuestComplementSurcharge = 50, extraGuestComplementCount = 1, complementAmount = 50, finalPrice = 697.8 WHERE id = 1").run();
  depart(model, [{ kind: 'extraGuests', id: 0 }]);
  assert.equal(db.prepare('SELECT extraGuestSurchargeOffered AS o FROM reservations WHERE id = 1').get().o, 1);
  assert.equal(finalPrice(db), 647.8);
});
