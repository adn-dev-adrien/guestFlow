// specs/linen/bathrobe-stay-option.md rules 4, 6, 9, 10 — the bathrobe is the third arrival-SAS upsell, and the bath linen takes an adjustable count: offer, price, commit, offered, reopen, undo.

process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const model = require('../domains/reservations/models/reservationsModel');

const PROPERTY = 8803;
const ROBE = 8803;
db.prepare("INSERT INTO properties (id, name, maxGuests, defaultCautionAmount) VALUES (?, 'Gite', 6, 0)").run(PROPERTY);
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (8803, 'Test', 'Sas')").run();
db.prepare("INSERT INTO options (id, title, price, priceType, countsAsBathrobe, autoOptionType) VALUES (?, 'Peignoir', 7, 'per_stay', 1, 'bathrobe')").run(ROBE);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(PROPERTY, ROBE);
db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price) VALUES (?, ?, 5)').run(PROPERTY, ROBE);
const LINEN = db.prepare("SELECT id FROM options WHERE autoOptionType = 'bathroom_linen'").get().id;
db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)').run(PROPERTY, LINEN);
db.prepare('UPDATE options SET price = 8, priceType = ? WHERE id = ?').run('per_person', LINEN);
db.prepare('DELETE FROM property_option_prices WHERE propertyId = ? AND optionId = ?').run(PROPERTY, LINEN);

let day = 0;
function seedStay() {
  day += 1;
  const start = `2097-06-${String(day).padStart(2, '0')}`;
  const end = `2097-06-${String(day + 2).padStart(2, '0')}`;
  return Number(db.prepare(`INSERT INTO reservations
      (propertyId, clientId, startDate, endDate, adults, children, teens, babies, platform, totalPrice, discountPercent, finalPrice, depositAmount, balanceAmount, kind, checkInTime, checkOutTime, complementAmount)
      VALUES (?, 8803, ?, ?, 2, 2, 1, 0, 'direct', 0, 0, 0, 0, 0, 'reservation', '16:00', '10:00', 0)`).run(PROPERTY, start, end).lastInsertRowid);
}
const row = (id, optionId) => db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, optionId);

test('the offer: adults + teens by default, the property price, bounded by max(party, capacity)', () => {
  const id = seedStay();
  const { bathrobe } = model.getSasUpsellOptions(id);
  assert.deepEqual([bathrobe.optionId, bathrobe.unitPrice, bathrobe.defaultCount, bathrobe.count, bathrobe.maxCount, bathrobe.totalPrice], [ROBE, 5, 3, 3, 6, 15]);
  assert.equal(model.getSasUpsellOptions(id, { bathrobe: 99 }).bathrobe.count, 6);
  assert.equal(model.getSasUpsellOptions(id, { bathrobe: 1 }).bathrobe.totalPrice, 5);
  assert.equal(model.getSasUpsellOptions(id, { bathLinen: 99 }).bathLinen.count, 6, 'bath linen: same bounds');
});

test('the bath linen keeps its default (the whole party, children included) and takes an adjustable count', () => {
  const id = seedStay();
  const { bathLinen } = model.getSasUpsellOptions(id);
  assert.deepEqual([bathLinen.defaultCount, bathLinen.count, bathLinen.totalPrice, bathLinen.cardPersons], [5, 5, 40, null]);
  const three = model.getSasUpsellOptions(id, { bathLinen: 3 }).bathLinen;
  assert.deepEqual([three.count, three.totalPrice, three.cardPersons], [3, 24, 3]);
});

test('commit: the bathrobe is stored with its count, routed to the arrival complement and tagged as the SAS\'s own', () => {
  const id = seedStay();
  model.commitArrivalSas(id, { bathrobeAdded: true, bathrobeCount: 2 });
  const stored = row(id, ROBE);
  assert.deepEqual([stored.quantity, stored.billedUnits, stored.unitPrice, stored.totalPrice, stored.inComplement, stored.sasArrivalOrigin, stored.offered], [2, 2, 5, 10, 1, 1, 0]);
  assert.equal(db.prepare('SELECT complementAmount FROM reservations WHERE id = ?').get(id).complementAmount, 10);
});

test('commit: a bath linen count is stored as the people served, the whole party stays NULL', () => {
  const id = seedStay();
  model.commitArrivalSas(id, { bathLinenAdded: true, bathLinenPersons: 3 });
  assert.deepEqual([row(id, LINEN).cardPersons, row(id, LINEN).billedUnits, row(id, LINEN).totalPrice], [3, 3, 24]);
  model.commitArrivalSas(id, { bathLinenAdded: true, bathLinenPersons: 5 });
  assert.deepEqual([row(id, LINEN).cardPersons, row(id, LINEN).billedUnits], [null, 5]);
  model.commitArrivalSas(id, { bathLinenAdded: true });
  assert.equal(row(id, LINEN).billedUnits, 5, 'no count sent: today\'s result');
});

test('offered: the bathrobe stays on the fiche at 0, reopen reads the stored count, undo removes it', () => {
  const id = seedStay();
  model.commitArrivalSas(id, { bathrobeAdded: true, bathrobeCount: 2, bathrobeOffered: true });
  assert.deepEqual([row(id, ROBE).totalPrice, row(id, ROBE).offered, row(id, ROBE).quantity], [0, 1, 2]);
  const reopened = model.getSasUpsellOptions(id).bathrobe;
  assert.deepEqual([reopened.sasOrigin, reopened.present, reopened.count], [true, true, 2]);
  model.commitArrivalSas(id, { bathrobeAdded: false });
  assert.equal(row(id, ROBE), undefined);
});

test('an untouched step (bathrobeAdded absent) leaves the row as it is', () => {
  const id = seedStay();
  model.commitArrivalSas(id, { bathrobeAdded: true, bathrobeCount: 2 });
  model.commitArrivalSas(id, { cleaningAdded: false });
  assert.equal(row(id, ROBE).quantity, 2);
});

test('rule 9: not offerable when the fiche already holds it, when not linked to the property, or archived', () => {
  const held = seedStay();
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, ?, 2, 5, 2, ?, 10)').run(held, ROBE, 'per_stay');
  assert.equal(model.getBathrobeOfferForReservation(model.getByIdWithDetails(held)).available, false);
  model.commitArrivalSas(held, { bathrobeAdded: true });
  assert.equal(row(held, ROBE).sasArrivalOrigin, 0, 'a row of the fiche is never touched');

  const id = seedStay();
  assert.equal(model.getBathrobeOfferForReservation(model.getByIdWithDetails(id)).available, true);
  db.prepare('DELETE FROM property_options WHERE propertyId = ? AND optionId = ?').run(PROPERTY, ROBE);
  assert.equal(model.getBathrobeOfferForReservation(model.getByIdWithDetails(id)).available, false);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(PROPERTY, ROBE);
  db.prepare("UPDATE options SET archivedAt = datetime('now') WHERE id = ?").run(ROBE);
  assert.equal(model.getBathrobeOfferForReservation(model.getByIdWithDetails(id)).available, false);
  db.prepare('UPDATE options SET archivedAt = NULL WHERE id = ?').run(ROBE);
});

test('the plan prices the recap line with the count, under the option\'s own title', () => {
  const id = seedStay();
  const plan = model.planArrivalSas(id, { bathrobeAdded: true, bathrobeCount: 4 }, { withExistingLines: false });
  const line = plan.lines.find((l) => l.key === 'bathrobe');
  assert.deepEqual([line.label, line.qty, line.unitPrice, line.real, line.billed], ['Peignoir', 4, 5, 20, 20]);
});
