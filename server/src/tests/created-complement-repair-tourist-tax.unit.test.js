// specs/sas/force-item-to-complement.md rules 18-19 (adversarial review of the 2026-10-27 spec-review
// fixes) — a devis converted to a reservation carries its arrival complement
// (proven by its totals on a property WITH a tourist tax, finalPrice excluding it) instead of opening a new hole.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./reservationSaveFixture');
const devisModel = require('../domains/devis/models/devisModel');

const ROUTED = [{ optionId: 50, quantity: 1, inComplement: 1 }];

function withTax() {
  f.seed();
  f.db.prepare("UPDATE properties SET touristTaxMode = 'per_day_per_person', touristTaxPerDayPerPerson = 1.5 WHERE id = 1").run();
}

function devisWithRoutedLine(over = {}) {
  withTax();
  const created = devisModel.create({
    propertyId: 1, clientId: 1, startDate: f.inDays(281), endDate: f.inDays(284), adults: 2,
    platform: 'direct', selectedOptions: ROUTED, ...over,
  });
  assert.equal(created.error, undefined, created.error);
  return created.data.id;
}

test('a devis stores its arrival complement and the conversion carries it', () => {
  const devisId = devisWithRoutedLine();
  assert.equal(f.rowOf(devisId).complementAmount, 80);
  const converted = devisModel.convertToReservation(devisId);
  assert.equal(converted.error, undefined);
  assert.equal(f.rowOf(converted.data.reservationId).complementAmount, 80);
});

test('a devis stored before it kept the amount converts with the amount its totals prove', () => {
  const devisId = devisWithRoutedLine({ startDate: f.inDays(312), endDate: f.inDays(315), touristTaxInComplement: 1 });
  f.db.prepare('UPDATE reservations SET complementAmount = 0 WHERE id = ?').run(devisId);
  const converted = devisModel.convertToReservation(devisId);
  assert.equal(f.rowOf(converted.data.reservationId).complementAmount, 89);
});
