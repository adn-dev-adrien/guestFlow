// specs/resources/outside-booking-client-record.md rule 21 and specs/clients/clients.md rule 19 — a client named by a session outside a stay cannot be deleted from the Clients page: the booking keeps its clientId.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');

const { db } = fx;
const clientsModel = require('../../../domains/clients/models/clientsModel').create(db);
const bath = fx.newResource({});

test('clients rule 19, rule 21 — a client with an unpaid team-made session is refused by the guarded delete, the booking keeps its client', () => {
  const clientId = fx.newClient({ firstName: 'Anne', lastName: 'Durand', email: 'anne.durand@example.test' });
  const made = fx.bookings.createBooking({ resourceId: bath, date: fx.DAY, startTime: '10:00', endTime: '11:00', clientId });
  assert.equal(made.ok, true, JSON.stringify(made));
  const message = 'Ce client a une séance hors séjour : changez d’abord son client.';
  assert.equal(clientsModel.deletionBlocker(clientId), message);
  assert.deepEqual(clientsModel.removeGuarded(clientId), { blocker: message });
  assert.equal(fx.bookings.rawById(made.id).clientId, clientId);
  assert.equal(fx.bookings.update(made.id, { notes: 'x' }).ok, true);
});

test('rule 21 — once the session has another client, the first one can be deleted', () => {
  const first = fx.newClient({ firstName: 'Paul', lastName: 'Martin', email: 'paul.martin@example.test' });
  const second = fx.newClient({ firstName: 'Zoé', lastName: 'Petit', email: 'zoe.petit@example.test' });
  const made = fx.bookings.createBooking({ resourceId: bath, date: fx.DAY, startTime: '12:00', endTime: '13:00', clientId: first });
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(fx.bookings.update(made.id, { clientId: second }).ok, true);
  assert.deepEqual(clientsModel.removeGuarded(first), { ok: true });
});
