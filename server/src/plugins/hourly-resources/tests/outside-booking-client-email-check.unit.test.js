// specs/resources/outside-booking-client-record.md rule 22 — the session's e-mail check is the core one (`emailAddress.isValidEmailAddress`): `a@b.c` accepted, `a<b@x.fr` refused, on the save and in the visitor migration.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');

const { db } = fx;
const bath = fx.newResource({});
const day = (n) => new Date(Date.parse(`${fx.DAY}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let offset = 0;
const weekday = () => {
  offset += 1;
  while ([0, 6].includes(new Date(`${day(offset)}T12:00:00Z`).getUTCDay())) offset += 1;
  return day(offset);
};

test('rule 22 — the session save judges the client\'s e-mail with the core check', () => {
  const short = fx.newClient({ firstName: 'Court', lastName: 'Tld', email: 'a@b.c' });
  const accepted = fx.bookings.createBooking({ resourceId: bath, date: weekday(), startTime: '10:00', endTime: '11:00', clientId: short });
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  const bracket = fx.newClient({ firstName: 'Chevron', lastName: 'Mail', email: 'a<b@x.fr' });
  const refused = fx.bookings.createBooking({ resourceId: bath, date: weekday(), startTime: '10:00', endTime: '11:00', clientId: bracket });
  assert.deepEqual([refused.status, refused.code], [400, 'CLIENT_EMAIL_REQUIRED']);
});

