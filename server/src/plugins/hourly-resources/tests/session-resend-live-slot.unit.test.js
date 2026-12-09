// specs/emails/outside-stay-email-log.md rule 25 + specs/emails/session-confirmation-warm-and-calendar.md rules 8-9 (loop-dec emails-1) — « Renvoyer » of a session confirmation reads the live slot of the booking, under the same calendar event.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');
const { buildPublicSessionController } = require('../publicSessionController');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const version = fx.publishTerms();
const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });

const sent = [];
const told = [];
const behaviour = { fail: null, disabled: false, template: null };
const english = {
  resourceName: (id, fr) => (id === bath ? 'Nordic bath' : fr),
  optionTitle: (id, fr) => fr,
};
const owners = {};
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders,
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [],
  notify: (notice) => told.push(notice),
  sendTemplate: async (mail) => {
    if (behaviour.disabled) return { sent: false, skipped: 'disabled' };
    if (behaviour.fail) throw behaviour.fail;
    const rendered = renderLikeCore(mail, { template: behaviour.template });
    sent.push({ ...rendered, stableKey: mail.stableKey, invitation: mail.invitation ? mail.invitation(rendered.lang) : null });
    return { sent: true };
  },
  names: (lang) => (lang === 'en' ? english : null),
  money: (cents) => `€${cents / 100}`,
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
  resendOwnerOf: (kind) => owners[kind] || null,
});

const contact = {
  resourceId: bath, minutes: 60, firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.test', phone: '06 12 34 56 78', people: 2, termsVersionId: version.id, visitor: { ip: '203.0.113.9', userAgent: 'test' },
};
let nextHour = 10;
const order = async (extra = {}) => {
  const start = `${fx.DAY}T${String(nextHour).padStart(2, '0')}:00`;
  nextHour += 1;
  const answer = await service.confirm({ ...contact, start, ...extra });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  return fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
};
const pay = (o) => service.paid({ ref: o.ref, linkId: 1, amountCents: o.dueCents });
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const reset = () => { sent.length = 0; told.length = 0; behaviour.fail = null; behaviour.disabled = false; behaviour.template = null; };

test('rule 25 — a session moved or extended after the order is confirmed again at its live hours and party, under the same event uid', async () => {
  reset();
  const o = await order();
  pay(o);
  await settle();
  const booked = orders.find(o.ref);
  assert.equal(sent[0].invitation.start, '10:00');
  fx.db.prepare("UPDATE resource_bookings SET startTime = '16:00', endTime = '17:00', people = 4 WHERE id = ?").run(booked.bookingId);
  sent.length = 0;
  await service.resendConfirmation({ mailKey: `session-booking:${o.ref}`, to: 'marie@example.test' });
  assert.match(sent[0].text, /de 16 h à 17 h|from 4 pm to 5 pm/);
  assert.doesNotMatch(sent[0].text, /de 10 h/);
  assert.deepEqual([sent[0].invitation.uid, sent[0].invitation.start, sent[0].invitation.end], [`session-${o.ref}`, '16:00', '17:00']);
});
