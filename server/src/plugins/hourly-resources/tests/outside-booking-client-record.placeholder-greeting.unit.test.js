// specs/resources/outside-booking-client-record.md rule 23 — a stored placeholder name (migration's « Client séance n° <id> », the voucher use's « Bénéficiaire du bon cadeau ») greets nobody.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { isPlaceholderName } = require('../clientNames');
const { createSessionAccess } = require('../sessionAccess');

const bath = fx.newResource({});
const access = createSessionAccess({ db: fx.db, offer: fx.offer, bookings: () => fx.bookings, visits: () => fx.visits });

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
