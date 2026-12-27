const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, insertRow, settings, property, client, option } = require('./testDb');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it (specs/tech/server-test-isolation.md rule 6). */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

function freshModel() {
  const db = testDb();
  db.generateDevisNumber = () => 'D-TEST-001';
  // directDepositEnabled / depositEnabled: the hand-built tables lacked these columns, so the engine read the deposit as ON; the real defaults are 0.
  settings(db, { quoteValidityDays: 30, directDepositEnabled: 1 });
  property(db, { id: 1, name: 'Maison test', depositPercent: 30, depositEnabled: 1, defaultCautionAmount: 500 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  option(db, { id: 1, title: 'Ménage', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return { model: devisModel.buildModel(db), db };
}

const BASE = { propertyId: 1, clientId: 1, startDate: inDays(-116), endDate: inDays(-113), adults: 2 };

test('create persists the devis + lines with engine prices (360 stay + 50 option)', () => {
  const { model, db } = freshModel();
  const result = model.create({ ...BASE, selectedOptions: [{ optionId: 1, quantity: 1 }] });
  assert.equal(result.status, 201);
  const full = result.data;
  assert.equal(full.devisNumber, 'D-TEST-001');
  assert.equal(full.totalPrice, 360);   // engine accommodation (120 × 3 nights)
  assert.equal(full.finalPrice, 410);   // 360 + 50 option
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_options WHERE reservationId = ?').get(full.id).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_nights WHERE reservationId = ?').get(full.id).c, 3);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM reservation_history WHERE reservationId = ? AND eventType = 'create'").get(full.id).c, 1);
});

test('create honours a manual accommodation price (override 300 → final 350)', () => {
  const { model } = freshModel();
  const result = model.create({ ...BASE, customPrice: 300, selectedOptions: [{ optionId: 1, quantity: 1 }] });
  assert.equal(result.data.totalPrice, 360);   // engine accommodation unchanged
  assert.equal(result.data.finalPrice, 350);   // 300 manual + 50 option
  assert.equal(result.data.customPrice, 300);
});

// specs/payments/deposit-blocks-the-dates.md rules 4-5 + 7 — a devis being created is booked TODAY. The engine
// has no clock, so the model injects the day; passing null (as it did) persisted a schedule computed as
// if the booking day were unknown — an acompte on a stay too close to collect one, and a solde deadline
// free to land in the past — while the fiche's live recompute, which does inject today, showed the
// right thing. Found on the dev server: the screen said « Acompte 0,00 € », the stored row said 130,25 €.
// Local calendar days: a local date read back in UTC lost a day between midnight and 2 h when the range crossed the change of hour.
const daysFromToday = (days) => addDaysToIsoDate(todayIso(), days);

test('a devis created for a stay inside the solde window persists NO acompte', () => {
  const { model, db } = freshModel();
  db.prepare('UPDATE properties SET balanceDaysBefore = 30 WHERE id = 1').run();
  const full = model.create({
    ...BASE, startDate: daysFromToday(10), endDate: daysFromToday(13),
  }).data;

  const row = db.prepare('SELECT depositAmount, balanceAmount, depositDueDate, balanceDueDate, validUntil FROM reservations WHERE id = ?').get(full.id);
  assert.equal(row.depositAmount, 0, 'stored: no acompte on a last-minute quote');
  assert.equal(row.balanceAmount, 360, 'the whole stay rides the single payment');
  assert.equal(row.depositDueDate, null);
  assert.equal(row.balanceDueDate, row.validUntil, 'due on the day the quote stops promising the dates');
  assert.ok(row.balanceDueDate >= daysFromToday(0), 'a deadline in the past would be unchaseable');
  assert.equal(full.depositAmount, 0, 'and the fiche reads the same thing as the row');
});

test('a devis created well ahead keeps its acompte', () => {
  const { model, db } = freshModel();
  db.prepare('UPDATE properties SET balanceDaysBefore = 30 WHERE id = 1').run();
  const full = model.create({
    ...BASE, startDate: daysFromToday(90), endDate: daysFromToday(93),
  }).data;

  const row = db.prepare('SELECT depositAmount, balanceAmount FROM reservations WHERE id = ?').get(full.id);
  assert.equal(row.depositAmount, 108, '30 % of 360');
  assert.equal(row.balanceAmount, 252);
});

test('create validates required fields and property existence', () => {
  const { model } = freshModel();
  assert.equal(model.create({ clientId: 1, startDate: 'a', endDate: 'b' }).status, 400); // no propertyId
  assert.equal(model.create({ ...BASE, propertyId: 999 }).status, 404); // unknown property
});

test('update recomputes, replaces lines and records a history entry (audit fix)', () => {
  const { model, db } = freshModel();
  const created = model.create({ ...BASE, selectedOptions: [{ optionId: 1, quantity: 1 }] }).data;
  const historyBefore = db.prepare('SELECT COUNT(*) c FROM reservation_history WHERE reservationId = ?').get(created.id).c;

  // Drop the option and apply a manual price → final becomes 300, option line removed.
  const updated = model.update(created.id, { ...BASE, customPrice: 300, selectedOptions: [] }).data;
  assert.equal(updated.finalPrice, 300);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_options WHERE reservationId = ?').get(created.id).c, 0);
  const historyAfter = db.prepare('SELECT COUNT(*) c FROM reservation_history WHERE reservationId = ?').get(created.id).c;
  assert.ok(historyAfter > historyBefore, 'an update history entry should be recorded'); // was always 0 before the fix
});

test('update on a missing devis → 404', () => {
  const { model } = freshModel();
  assert.equal(model.update(9999, BASE).status, 404);
});
