// specs/emails/stay-confirmation-calendar-invitation.md rule 12 — « Renvoyer » of a session cancellation says the hours the first notice cancelled (the live slot at the deletion), not the hours the session was booked at.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');
const { createController } = require('../controller');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const version = fx.publishTerms();
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });

const sent = [];
const sentKeys = new Map();
const behaviour = { fail: null, disabled: false, owner: null };
const english = { resourceName: (id, fr) => (id === bath ? 'Nordic bath' : fr), optionTitle: (id, fr) => fr };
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
    if (behaviour.disabled) return { sent: false, skipped: 'disabled' };
    if (behaviour.fail) throw behaviour.fail;
    const invitation = typeof mail.invitation === 'function' ? mail.invitation(mail.lang) : mail.invitation;
    sent.push({ ...renderLikeCore(mail), invitation });
    return { sent: true };
  },
  sentCount: (mailKey) => sentKeys.get(mailKey) || 0,
  resendOwnerOf: () => behaviour.owner,
  names: (lang) => (lang === 'en' ? english : null),
  money: (cents) => `€${cents / 100}`,
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});

const contact = {
  resourceId: bath, minutes: 60, firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 'test' },
};

test('rule 12 — booked 10-11, moved 15-16, deleted: the resend says « de 15 h à 16 h », in the text and in the calendar file', async () => {
  const answer = await service.confirm({ ...contact, start: `${fx.DAY}T10:00` });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const row = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
  assert.deepEqual(service.paid({ ref: row.ref, linkId: 1, amountCents: row.dueCents }), { effect: 'session-booked' });
  await new Promise((resolve) => { setImmediate(resolve); });
  sent.length = 0;
  sentKeys.set(`session-booking:${row.ref}`, 1);
  const order = orders.find(row.ref);
  fx.db.prepare('UPDATE resource_bookings SET startTime = ?, endTime = ? WHERE id = ?').run('15:00', '16:00', order.bookingId);
  const notice = service.cancellationOf(order.bookingId);
  fx.db.prepare('DELETE FROM resource_bookings WHERE id = ?').run(order.bookingId);
  await notice.send();
  assert.match(sent[0].text, /de 15 h à 16 h/);
  await service.resendCancellation({ mailKey: `session-cancellation:${order.ref}`, to: 'marie@example.test' });
  assert.match(sent[1].text, /de 15 h à 16 h/);
  assert.deepEqual([sent[1].invitation.start, sent[1].invitation.end], ['15:00', '16:00']);
});
