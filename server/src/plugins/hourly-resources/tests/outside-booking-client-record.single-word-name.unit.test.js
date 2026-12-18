// specs/resources/outside-booking-client-record.md rule 23 — a name typed with a single word is the FIRST name (last name empty), and every greeting that reads an empty first name falls back to the full name.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { namesOf, isPlaceholderName } = require('../clientNames');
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

// rule 23 — a stored placeholder name (migration's « Client séance n° <id> », the voucher use's « Bénéficiaire du bon cadeau ») greets nobody.
test('rule 23 — one list of placeholder names', () => {
  assert.equal(isPlaceholderName('Bénéficiaire du bon cadeau'), true);
  assert.equal(isPlaceholderName('Client séance n° 12'), true);
  assert.equal(isPlaceholderName('Dupont'), false);
});

test('rule 23 — a voucher recipient stored under the fallback name is greeted by nobody', () => {
  const clientId = fx.newClient({ firstName: '', lastName: 'Bénéficiaire du bon cadeau', email: 'bon@example.test' });
  const made = fx.bookings.createBooking({ resourceId: bath, date: fx.DAY, startTime: '09:00', endTime: '10:00', clientId, notes: '' });
  assert.equal(made.error, undefined, JSON.stringify(made));
  assert.equal(access.sessionOf(Number(made.id)).firstName, '');
});
