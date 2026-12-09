// specs/guest-app/guest-app-bath-session-access.md rule 22 and specs/emails/outside-stay-email-log.md rule 25 (loop-dec emails-2) — the team's « Envoyer la confirmation » goes through the booking's own owner when it has one, and its history row can be re-sent.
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

const PLAIN_DAY = fx.DAY;
const teamBooking = (hour, { voucher = false } = {}) => {
  if (voucher) return fx.bookCovered({ resourceId: bath, start: `${String(hour).padStart(2, '0')}:00`, minutes: 60, ref: `BC-2026-00${hour}` }).answer.bookingId;
  const quote = fx.offer.quote({ resourceId: bath, date: PLAIN_DAY, start: `${String(hour).padStart(2, '0')}:00`, coveredBand: 'day', coveredMinutes: 60, coveredPeriod: null });
  const answer = fx.offer.bookOutside({
    resourceId: bath,
    date: PLAIN_DAY,
    start: `${String(hour).padStart(2, '0')}:00`,
    end: quote.endTime,
    customer: { name: 'Léa Martin', email: 'lea@example.test', phone: '0612345678' },
    fulfilments: [{ role: 'session', ...quote.session.line }],
    lines: [],
    tenders: [{ method: 'card', amountCents: quote.session.totalCents, source: 'payment-link:1' }],
    channel: 'mon-bain',
    now: fx.NOW,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  return answer.bookingId;
};

test('rule 22 — the confirmation sent by the team on a booking without order is recorded as booking-<id> and « Renvoyer » sends it again', async () => {
  reset();
  const id = teamBooking(12);
  await service.sendBookingConfirmation({ bookingId: id, to: 'lea@example.test' });
  assert.equal(sent[0].record.mailKey, `session-booking:booking-${id}`);
  assert.equal(sent[0].record.label, 'Confirmation de séance');
  sent.length = 0;
  fx.db.prepare("UPDATE resource_bookings SET startTime = '15:00', endTime = '16:00' WHERE id = ?").run(id);
  await service.resendConfirmation({ mailKey: `session-booking:booking-${id}`, to: 'lea@example.test' });
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].invitation.uid, sent[0].invitation.start], [`session-booking-${id}`, '15:00']);
  fx.db.prepare("UPDATE standalone_sales SET cancelledAt = datetime('now') WHERE id = (SELECT CAST(substr(saleRef, 12) AS INTEGER) FROM resource_bookings WHERE id = ?)").run(id);
  await assert.rejects(service.resendConfirmation({ mailKey: `session-booking:booking-${id}`, to: 'lea@example.test' }), { message: 'La séance est annulée.', refused: true });
});

test('rule 22 — a booking made from the website keeps its own uid, key and label when the team sends the confirmation', async () => {
  reset();
  const o = await order();
  pay(o);
  await settle();
  const booked = orders.find(o.ref);
  sent.length = 0;
  await service.sendBookingConfirmation({ bookingId: booked.bookingId, to: 'marie@example.test' });
  assert.equal(sent.length, 1);
  assert.deepEqual(
    [sent[0].invitation.uid, sent[0].record.mailKey, sent[0].record.label],
    [`session-${o.ref}`, `session-booking:${o.ref}`, 'Confirmation de séance'],
  );
});

test('rule 22 — a booking made with a voucher use is confirmed by the voucher\'s owner (its uid and key), the template switched off answers « disabled »', async () => {
  reset();
  fx.db.exec("CREATE TABLE IF NOT EXISTS gift_voucher_uses (id INTEGER PRIMARY KEY, state TEXT, bookingId INTEGER)");
  const bookingId = teamBooking(14);
  fx.db.prepare("INSERT INTO gift_voucher_uses (id, state, bookingId) VALUES (77, 'booked', ?)").run(bookingId);
  const calls = [];
  owners['voucher-use'] = async (args) => { calls.push(args); };
  const done = await service.sendBookingConfirmation({ bookingId, to: 'lea@example.test' });
  assert.deepEqual(calls, [{ mailKey: 'gift-voucher-use:77', to: 'lea@example.test' }]);
  assert.equal(done.sent, true);
  assert.equal(sent.length, 0);
  owners['voucher-use'] = async () => { throw Object.assign(new Error('Le modèle de l’e-mail est désactivé.'), { refused: true }); };
  assert.equal((await service.sendBookingConfirmation({ bookingId, to: 'lea@example.test' })).skipped, 'disabled');
  delete owners['voucher-use'];
});

test('rule 22 — the team send on a booking paid with a voucher but without voucher use is labelled by its template « Confirmation Mon bain »', async () => {
  reset();
  const { answer } = fx.bookCovered({ resourceId: bath, start: '17:00', minutes: 60, ref: 'BC-2026-0099' });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  await service.sendBookingConfirmation({ bookingId: answer.bookingId, to: 'lea@example.test' });
  assert.deepEqual([sent[0].stableKey, sent[0].record.label, sent[0].record.mailKey], ['voucher_use_confirmation', 'Confirmation Mon bain', `session-booking:booking-${answer.bookingId}`]);
});
