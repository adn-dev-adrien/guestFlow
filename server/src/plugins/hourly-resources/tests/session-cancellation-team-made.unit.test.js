// specs/emails/stay-confirmation-calendar-invitation.md rule 13 — deleting a team-made session whose old confirmation carried a calendar invitation (`session-booking:booking-<id>`) offers the cancellation notice too, with the same uid.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });
const sent = [];
const sentKeys = new Map();
// date-literal-ok: a stored instant nothing compares with today
const markInvited = (id) => fx.db.prepare("UPDATE resource_bookings SET invitationSentAt = '2026-11-01 10:00:00' WHERE id = ?").run(id);
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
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
  sentCount: (mailKey) => sentKeys.get(mailKey) || 0,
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
  const clientId = fx.newClient({ firstName: 'Léa', lastName: `Martin${who}`, email: `lea${who}@example.test` });
  const startTime = `${String(hour).padStart(2, '0')}:00`;
  hour += 1;
  const made = fx.bookings.createBooking({
    resourceId: bath, date: fx.DAY, startTime, endTime: `${String(hour).padStart(2, '0')}:00`, clientId, notes: '',
  });
  assert.equal(made.error, undefined, JSON.stringify(made));
  return Number(made.id);
};

test('rule 13 — a team-made session with an address and a sent invitation offers the notice; deleting it cancels the same uid', async () => {
  const id = teamMade();
  assert.equal(service.cancellationOf(id), null, 'no confirmation was sent');
  markInvited(id);
  const offered = service.cancellationOf(id);
  assert.equal(offered.to, 'lea1@example.test');
  fx.db.prepare('DELETE FROM resource_bookings WHERE id = ?').run(id);
  await offered.send();
  assert.equal(sent[0].invitation.cancel, true);
  assert.equal(sent[0].invitation.uid, `session-booking-${id}`);
  assert.equal(sent[0].mail.key, `session-cancellation:booking-${id}`);
});

test('rule 13 — nothing is offered without an address on the client', () => {
  const id = teamMade();
  fx.db.prepare('UPDATE clients SET email = ? WHERE id = (SELECT clientId FROM resource_bookings WHERE id = ?)').run('', id);
  markInvited(id);
  assert.equal(service.cancellationOf(id), null);
});
