// specs/resources/outside-booking-client-record.md rule 22 — the session's e-mail check is the core one (`emailAddress.isValidEmailAddress`): `a@b.c` accepted, `a<b@x.fr` refused, on the save and in the visitor migration.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { visitorsToClients } = require('../migrations');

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

test('rule 22 — the visitor migration keeps a@b.c and drops a<b@x.fr as the sale\'s e-mail', () => {
  let slot = 0;
  const visit = (email, name) => {
    slot += 1;
    const sale = db.prepare("INSERT INTO standalone_sales (soldAt, customerName, customerEmail, status) VALUES (?, ?, ?, 'paid')").run(fx.NOW.toISOString(), name, email).lastInsertRowid;
    return Number(db.prepare(`INSERT INTO resource_bookings (resourceId, clientName, date, startTime, endTime, saleRef)
      VALUES (?, ?, ?, '09:00', '10:00', ?)`).run(bath, name, day(300 + slot), `standalone:${sale}`).lastInsertRowid);
  };
  const good = visit('a@b.c', 'Bonmail');
  const bad = visit('a<b@x.fr', 'Mauvais');
  visitorsToClients(db);
  const emailOf = (id) => db.prepare('SELECT c.email FROM resource_bookings b JOIN clients c ON c.id = b.clientId WHERE b.id = ?').get(id).email;
  assert.equal(emailOf(good), 'a@b.c');
  assert.equal(emailOf(bad), '');
});
