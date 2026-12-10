// specs/resources/outside-booking-client-record.md rule 23 — a name typed with a single word is the FIRST name (last name empty), and every greeting that reads an empty first name falls back to the full name.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { visitorsToClients } = require('../migrations');
const { namesOf } = require('../clientNames');
const { createSessionAccess } = require('../sessionAccess');

const { db } = fx;
const bath = fx.newResource({});
const access = createSessionAccess({ db, offer: fx.offer, bookings: () => fx.bookings, visits: () => fx.visits });
let slot = 0;
const legacy = (name) => {
  slot += 1;
  return Number(db.prepare(`INSERT INTO resource_bookings (resourceId, clientName, date, startTime, endTime) VALUES (?, ?, ?, '09:00', '10:00')`)
    .run(bath, name, new Date(Date.parse(`${fx.DAY}T12:00:00Z`) + (200 + slot) * 86400000).toISOString().slice(0, 10)).lastInsertRowid);
};
const clientOf = (bookingId) => db.prepare('SELECT c.* FROM clients c JOIN resource_bookings b ON b.clientId = c.id WHERE b.id = ?').get(bookingId);

test('rule 23 — namesOf: one word is the first name, two words split on the first space, apart names win', () => {
  assert.deepEqual(namesOf({ name: 'Léa' }), { firstName: 'Léa', lastName: '' });
  assert.deepEqual(namesOf({ name: 'Marie Dupont' }), { firstName: 'Marie', lastName: 'Dupont' });
  assert.deepEqual(namesOf({ firstName: 'Ana', lastName: 'Silva', name: 'x' }), { firstName: 'Ana', lastName: 'Silva' });
});

test('rule 23 — the migration of a one-word session gives the client the first name, and « Mon bain » greets by it', () => {
  const id = legacy('Léa');
  visitorsToClients(db);
  assert.equal(clientOf(id).firstName, 'Léa');
  assert.equal(access.sessionOf(id).firstName, 'Léa');
});

test('rule 23 — a client already stored with an empty first name is greeted by its last name, never by the placeholder', () => {
  const named = legacy('Marie Dupont');
  visitorsToClients(db);
  db.prepare('UPDATE clients SET firstName = ?, lastName = ? WHERE id = ?').run('', 'Léa', clientOf(named).id);
  assert.equal(access.sessionOf(named).firstName, 'Léa');
  db.prepare('UPDATE clients SET lastName = ? WHERE id = ?').run(`Client séance n° ${named}`, clientOf(named).id);
  assert.equal(access.sessionOf(named).firstName, '');
});

test('rule 23 — an already-migrated row is not rewritten', () => {
  const id = legacy('Marie Dupont');
  visitorsToClients(db);
  const before = clientOf(id);
  visitorsToClients(db);
  assert.deepEqual(clientOf(id), before);
});
