const test = require('node:test');
const assert = require('node:assert/strict');

const icalModel = require('../domains/calendar/models/icalModel');
const { testDb, property, client } = require('./testDb');

function freshModel() {
  const db = testDb();
  property(db, { name: 'Gite' });
  client(db, { firstName: 'Real', lastName: 'Booking', email: 'real@x.fr' });
  client(db, { firstName: 'Quote', lastName: 'Devis', email: 'quote@x.fr' });
  db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, platform, adults, children) VALUES ('reservation', 1, 1, '2026-07-10', '2026-07-13', 'airbnb', 2, 0)").run();
  db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, platform, adults, children) VALUES ('devis', 1, 2, '2026-07-20', '2026-07-25', 'direct', 2, 0)").run();
  return { db, model: icalModel.buildModel(db) };
}

test('exportProperty includes real reservations but NEVER a devis (the fusion fix)', () => {
  const { model } = freshModel();
  const ics = model.exportProperty(1);
  const eventCount = (ics.match(/BEGIN:VEVENT/g) || []).length;
  assert.equal(eventCount, 1); // only the kind='reservation' row
  assert.ok(ics.includes('UID:reservation-1@guestflow.local'));
  assert.ok(!ics.includes('reservation-2@guestflow.local'), 'a devis must not appear in the public iCal feed');
});

test('exportProperty returns null for an unknown property', () => {
  const { model } = freshModel();
  assert.equal(model.exportProperty(999), null);
});

test('token: get-or-create is stable; regenerate replaces; lookup by token', () => {
  const { model } = freshModel();
  const t1 = model.getOrCreateToken(1);
  assert.ok(t1 && t1.length > 0);
  assert.equal(model.getOrCreateToken(1), t1); // stable

  const t2 = model.regenerateToken(1);
  assert.notEqual(t2, t1);
  assert.equal(model.findPropertyIdByToken(t2), 1);
  assert.equal(model.findPropertyIdByToken(t1), null); // old token gone
  assert.equal(model.findPropertyIdByToken('nope'), null);
});
