// specs/emails/stay-confirmation-calendar-invitation.md rule 13 — the « invitation was sent » fact lives on the booking (migration v23 copies it from the e-mail log), so the retention purge of the log does not lose the notice;
// a session with a voucher use but no live owner / no use confirmation falls back to it.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { bookingsInvitationSent } = require('../migrations');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const sent = [];
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders: createSessionOrdersModel(fx.db, { now: () => fx.NOW }),
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [],
  notify: () => {},
  sendTemplate: async (mail) => {
    const invitation = typeof mail.invitation === 'function' ? mail.invitation(mail.lang) : mail.invitation;
    sent.push({ ...renderLikeCore(mail), invitation, mail });
    return { sent: true };
  },
  sentCount: () => 0,
  resendOwnerOf: () => null,
  names: () => null,
  money: (cents) => `€${cents / 100}`,
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});

let hour = 8;
let who = 0;
const teamMade = () => {
  who += 1;
  const clientId = fx.newClient({ firstName: 'Léa', lastName: `Fact${who}`, email: `fact${who}@example.test` });
  const startTime = `${String(hour).padStart(2, '0')}:00`;
  hour += 1;
  const made = fx.bookings.createBooking({
    resourceId: bath, date: fx.DAY, startTime, endTime: `${String(hour).padStart(2, '0')}:00`, clientId, notes: '',
  });
  assert.equal(made.error, undefined, JSON.stringify(made));
  return Number(made.id);
};
const logRow = (id, status = 'sent') => fx.db.prepare(
  "INSERT INTO email_log (reservationId, status, renderedSubject, renderedBody, mailKey, kind) VALUES (0, ?, 's', 'b', ?, 'outside-stay')",
).run(status, `session-booking:booking-${id}`);

test('rule 13 — the migration copies the sent log rows onto the booking; the purge of the rows keeps the notice', async () => {
  const flagged = teamMade();
  const failed = teamMade();
  const none = teamMade();
  logRow(flagged);
  logRow(failed, 'failed');
  bookingsInvitationSent(fx.db);
  bookingsInvitationSent(fx.db);
  const fact = (id) => fx.db.prepare('SELECT invitationSentAt FROM resource_bookings WHERE id = ?').get(id).invitationSentAt;
  assert.ok(fact(flagged));
  assert.equal(fact(failed), null, 'a failed send is not an invitation in a calendar');
  assert.equal(fact(none), null);
  fx.db.prepare("DELETE FROM email_log WHERE mailKey LIKE 'session-booking:%'").run();
  const offered = service.cancellationOf(flagged);
  assert.equal(offered.to, `fact${who - 2}@example.test`);
  fx.db.prepare('DELETE FROM resource_bookings WHERE id = ?').run(flagged);
  await offered.send();
  assert.equal(sent.at(-1).invitation.cancel, true);
  assert.equal(sent.at(-1).invitation.uid, `session-booking-${flagged}`);
  assert.equal(service.cancellationOf(failed), null);
  assert.equal(service.cancellationOf(none), null);
});

test('rule 13 — a session with a voucher use but no live owner, or no sent use confirmation, still cancels the plugin\'s own invitation', async () => {
  fx.db.exec('CREATE TABLE IF NOT EXISTS gift_voucher_uses (id INTEGER PRIMARY KEY, bookingId INTEGER, state TEXT, email TEXT)');
  const id = teamMade();
  fx.db.prepare("INSERT INTO gift_voucher_uses (id, bookingId, state, email) VALUES (31, ?, 'booked', 'use@example.test')").run(id);
  assert.equal(service.cancellationOf(id), null, 'no invitation recorded');
  // date-literal-ok: a stored instant nothing compares with today
  // date-literal-ok: a stored instant nothing compares with today
  fx.db.prepare("UPDATE resource_bookings SET invitationSentAt = '2026-11-01 10:00:00' WHERE id = ?").run(id);
  const offered = service.cancellationOf(id);
  assert.equal(offered.to, `fact${who}@example.test`, 'no live owner: the team-made path answers');
  fx.db.prepare('DELETE FROM resource_bookings WHERE id = ?').run(id);
  await offered.send();
  assert.equal(sent.at(-1).invitation.uid, `session-booking-${id}`);
  fx.db.exec('DROP TABLE gift_voucher_uses');
});
