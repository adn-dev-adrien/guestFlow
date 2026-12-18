const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { testDb, insertRow, settings, property, client, option, reservation } = require('./testDb');

// Post-fusion: devis are reservations(kind='devis'); lines live in the reservation_* children.
function freshModel() {
  const db = testDb();
  db.generateDevisNumber = () => 'D-TEST-001';
  // directDepositEnabled: the establishment's « Acompte » switch ON — a column the old harness lacked reads as ON, the real default is not.
  settings(db, { quoteValidityDays: 30, directDepositEnabled: 1 });
  // depositEnabled: the deposit these figures assume (the real default is 0); balanceDaysBefore: due on the booking day (the old harness named a depositDaysBefore column the real table never had).
  property(db, { id: 1, name: 'Villa A', depositPercent: 30, depositEnabled: 1, balanceDaysBefore: 0 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont', phone: '0612345678' });
  option(db, { id: 1, title: 'Ménage', priceType: 'per_stay', price: 80 });
  insertRow(db, 'resources', { id: 1, name: 'Vélo', quantity: 1, priceType: 'per_stay', price: 10 }); // quantity 1: the old harness default; the real one is 0 (no stock)
  return { model: devisModel.buildModel(db), db };
}

function insertDevis(db, overrides = {}) {
  const d = {
    devisNumber: 'D-1', propertyId: 1, clientId: 1, devisStatus: 'draft', startDate: '2099-06-01', endDate: '2099-06-04',
    finalPrice: 400, touristTaxTotal: 30, ...overrides,
  };
  // NULL split: a legacy row with no stored acompte/solde, read by the historic derivation (the real columns default to 0, a stored « no acompte »).
  return reservation(db, { kind: 'devis', depositAmount: null, balanceAmount: null, ...d });
}

test('findById enriches with lines, client, property and payment schedule', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 80, 1, ?, 80)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_custom_options (reservationId, description, amount, sortOrder) VALUES (?, ?, 25, 0)').run(id, 'Extra');
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 10, 1, ?, 10)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_nights (reservationId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, ?, ?)').run(id, '2099-06-01', 'Standard', 'fixed', 100);

  const full = model.findById(id);
  assert.equal(full.options.length, 2); // option + custom option
  assert.equal(full.resources.length, 1);
  assert.equal(full.nights.length, 1);
  assert.equal(full.client.firstName, 'Jean');
  assert.equal(full.property.name, 'Villa A');
  // schedule: (400 + 30) * 30% = 129 deposit
  assert.equal(full.depositAmount, 129);
  assert.equal(full.balanceAmount, 301);
  assert.equal(model.findById(9999), null);
});

test('updateStatus validates, records history, and blocks converted devis', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  const res = model.updateStatus(id, 'sent');
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 'sent');
  assert.equal(model.getHistory(id).length, 1); // status change recorded

  assert.equal(model.updateStatus(id, 'bogus').status, 400);
  assert.equal(model.updateStatus(9999, 'sent').status, 404);

  db.prepare("UPDATE reservations SET devisStatus = 'converted' WHERE id = ?").run(id);
  assert.equal(model.updateStatus(id, 'sent').status, 400);
});

test('remove deletes / 404', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  assert.equal(model.remove(9999).status, 404);
  assert.equal(model.remove(id).ok, true);
  assert.equal(model.findById(id), null);
});

test('convertToReservation copies lines, marks converted, blocks double conversion', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 80, 1, ?, 80)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 10, 1, ?, 10)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields, createdAt) VALUES (?, ?, ?, ?)').run(id, 'create', '[]', '2026-05-01 10:00:00');

  const result = model.convertToReservation(id);
  assert.equal(result.ok, true);
  const reservationId = result.data.reservationId;
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_options WHERE reservationId = ?').get(reservationId).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_resources WHERE reservationId = ?').get(reservationId).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_history WHERE reservationId = ?').get(reservationId).c, 1);
  assert.equal(db.prepare("SELECT kind FROM reservations WHERE id = ?").get(reservationId).kind, 'reservation');
  const devisRow = db.prepare('SELECT devisStatus, convertedReservationId FROM reservations WHERE id = ?').get(id);
  assert.equal(devisRow.devisStatus, 'converted');
  assert.equal(devisRow.convertedReservationId, reservationId);

  assert.equal(model.convertToReservation(id).status, 400); // already converted
});

test('convertFromReservation creates a devis copying the reservation lines', () => {
  const { model, db } = freshModel();
  const rid = db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, finalPrice) VALUES ('reservation', 1, 1, ?, ?, 400)").run('2099-06-01', '2099-06-04').lastInsertRowid;
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 80, 1, ?, 80)').run(rid, 'per_stay');
  db.prepare('INSERT INTO reservation_nights (reservationId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, ?, ?)').run(rid, '2099-06-01', 'Standard', 'fixed', 100);

  const result = model.convertFromReservation(rid);
  assert.equal(result.status, 201);
  assert.equal(result.data.devisNumber, 'D-TEST-001');
  assert.equal(result.data.options.length, 1);
  assert.equal(result.data.nights.length, 1);
});

// specs/site/public-api.md follow-up — devis list can filter by origin (public = WordPress booking
// requests created with requestOrigin='public'; internal = everything else).
test('list filters by requestOrigin (public / internal)', () => {
  const { model, db } = freshModel();
  let n = 0; // devisNumber is UNIQUE on the real table
  const mk = (origin) => insertDevis(db, { devisNumber: `D-${n += 1}`, finalPrice: 300, touristTaxTotal: 0, requestOrigin: origin });
  const pub = mk('public');
  const intA = mk(null);
  const intB = mk('internal-ish-nonpublic'); // any non-'public' value counts as internal

  const all = model.list({});
  assert.equal(all.length, 3);

  const publics = model.list({ requestOrigin: 'public' });
  assert.deepEqual(publics.map((d) => d.id), [pub]);

  const internals = model.list({ requestOrigin: 'internal' }).map((d) => d.id).sort((a, b) => a - b);
  assert.deepEqual(internals, [intA, intB].sort((a, b) => a - b));
});
