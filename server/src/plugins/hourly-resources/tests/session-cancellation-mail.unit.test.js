// specs/emails/stay-confirmation-calendar-invitation.md rules 9-11 — the notice of a deleted session: offered only after a sent confirmation and with an address, sent only on the
// operator's tick, its facts read before the deletion, the cancel of the confirmation's event (same UID), a failure that never undoes the deletion, and « Renvoyer ».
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
let nextHour = 10;
const bookedOrder = async (extra = {}) => {
  const start = `${fx.DAY}T${String(nextHour).padStart(2, '0')}:00`;
  nextHour += 1;
  const answer = await service.confirm({ ...contact, start, ...extra });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const row = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
  assert.deepEqual(service.paid({ ref: row.ref, linkId: 1, amountCents: row.dueCents }), { effect: 'session-booked' });
  await new Promise((resolve) => { setImmediate(resolve); });
  sent.length = 0; // the confirmation the payment sent is not what these tests read
  return orders.find(row.ref);
};
const confirmationSent = (order) => sentKeys.set(`session-booking:${order.ref}`, 1);
const reset = () => { sent.length = 0; sentKeys.clear(); behaviour.fail = null; behaviour.disabled = false; behaviour.owner = null; };

test('rule 10 — the notice is offered only once a confirmation of that session was sent, and only with an address', async () => {
  reset();
  const o = await bookedOrder();
  assert.equal(service.cancellationOf(o.bookingId), null, 'no confirmation sent yet');
  confirmationSent(o);
  const offered = service.cancellationOf(o.bookingId);
  assert.equal(offered.to, 'marie@example.test');
  fx.db.prepare('UPDATE resource_session_orders SET email = ? WHERE ref = ?').run('', o.ref);
  assert.equal(service.cancellationOf(o.bookingId), null, 'no address');
  assert.equal(service.cancellationOf(987654), null, 'no such booking');
});

test('rules 9-10 — ticked: the notice leaves in the order\'s language with the cancel of the confirmation\'s event (same UID, the confirmation\'s mail key)', async () => {
  reset();
  const o = await bookedOrder({ language: 'en' });
  confirmationSent(o);
  const notice = service.cancellationOf(o.bookingId);
  await notice.send();
  assert.equal(sent.length, 1);
  const [mail] = sent;
  assert.equal(mail.stableKey, 'session_cancellation_notice');
  assert.equal(mail.lang, 'en');
  assert.match(mail.subject, /^Your nordic bath on \w+ \d{1,2} \w+ is cancelled$/);
  assert.match(mail.text, /^Hello Marie,\n\nYour nordic bath on .+, from .+ to .+, is cancelled\./);
  assert.equal(/calendar|agenda/i.test(mail.text), false, 'no sentence about the calendar');
  assert.deepEqual([mail.invitation.uid, mail.invitation.cancel, mail.invitation.confirmationMailKey], [`session-${o.ref}`, true, `session-booking:${o.ref}`]);
  assert.deepEqual([mail.invitation.date, mail.invitation.start], [o.date, o.startTime]);
  assert.equal(mail.invitation.summaryName, 'Nordic bath');
  assert.deepEqual(
    [mail.record.kind, mail.record.label, mail.record.mailKey, mail.record.saleId, mail.record.clientLabel],
    ['session-cancellation', 'Annulation de séance', `session-cancellation:${o.ref}`, o.saleId, 'Marie Dupont'],
  );
  assert.equal(mail.record.ficheUrl, undefined, 'the fiche is gone with the booking');
});

test('rule 9 — French by default, with the day and the hours of the session', async () => {
  reset();
  const o = await bookedOrder();
  confirmationSent(o);
  await service.cancellationOf(o.bookingId).send();
  assert.match(sent[0].subject, /^Votre bain nordique du .+ est annulé$/);
  assert.match(sent[0].text, /^Bonjour Marie,\n\nVotre bain nordique du .+, de .+ à .+, est annulé\.\n\nUne question \? Répondez simplement à ce mail/);
});

test('rule 10 — the facts are read before the deletion: deleting the booking afterwards changes nothing of the notice', async () => {
  reset();
  const o = await bookedOrder();
  confirmationSent(o);
  const notice = service.cancellationOf(o.bookingId);
  fx.db.prepare('DELETE FROM resource_bookings WHERE id = ?').run(o.bookingId);
  await notice.send();
  assert.deepEqual([sent[0].invitation.date, sent[0].invitation.start], [o.date, o.startTime]);
});

test('rule 10 — a failed send throws to the caller (the core recorded it `failed`); a switched-off template answers « disabled »', async () => {
  reset();
  const o = await bookedOrder();
  confirmationSent(o);
  behaviour.fail = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
  await assert.rejects(() => service.cancellationOf(o.bookingId).send(), /ETIMEDOUT/);
  behaviour.fail = null;
  behaviour.disabled = true;
  assert.deepEqual(await service.cancellationOf(o.bookingId).send(), { sent: false, skipped: 'disabled' });
});

test('« Renvoyer » — the same mail and the same cancel again, from the order; refused when the order is gone or the template is off', async () => {
  reset();
  const o = await bookedOrder();
  confirmationSent(o);
  await service.cancellationOf(o.bookingId).send();
  await service.resendCancellation({ mailKey: `session-cancellation:${o.ref}`, to: 'marie@example.test' });
  assert.equal(sent.length, 2);
  assert.deepEqual([sent[1].invitation.uid, sent[1].invitation.cancel], [`session-${o.ref}`, true]);
  assert.equal(sent[1].subject, sent[0].subject);
  await assert.rejects(() => service.resendCancellation({ mailKey: 'session-cancellation:unknown', to: 'a@b.test' }), { refused: true });
  behaviour.disabled = true;
  await assert.rejects(() => service.resendCancellation({ mailKey: `session-cancellation:${o.ref}`, to: 'a@b.test' }), { refused: true, message: 'Le modèle de l’e-mail est désactivé.' });
});

test('rule 10 — a « Mon bain » session is handed to the voucher plugin\'s owner with the session as it stands, when a confirmation of that use was sent', async () => {
  reset();
  fx.db.exec(`CREATE TABLE IF NOT EXISTS gift_voucher_uses (id INTEGER PRIMARY KEY, bookingId INTEGER, state TEXT, email TEXT)`);
  const calls = [];
  behaviour.owner = async (args) => { calls.push(args); };
  const o = await bookedOrder();
  fx.db.prepare('UPDATE resource_session_orders SET state = ? WHERE ref = ?').run('lapsed', o.ref);
  fx.db.prepare("INSERT INTO gift_voucher_uses (id, bookingId, state, email) VALUES (7, ?, 'booked', 'bain@example.test')").run(o.bookingId);
  assert.equal(service.cancellationOf(o.bookingId), null, 'no confirmation of that use was sent');
  sentKeys.set('gift-voucher-use:7', 1);
  const notice = service.cancellationOf(o.bookingId);
  assert.equal(notice.to, 'bain@example.test');
  await notice.send();
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].mailKey, calls[0].to], ['gift-voucher-use-cancellation:7', 'bain@example.test']);
  assert.deepEqual(calls[0].slot, { date: o.date, startTime: o.startTime, endTime: o.endTime, people: o.people });
  behaviour.owner = null;
  assert.equal(service.cancellationOf(o.bookingId), null, 'the voucher plugin is off: nothing to hand to');
  fx.db.exec('DROP TABLE gift_voucher_uses');
});

// ── the delete endpoint ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function reply() {
  const res = { statusCode: 200 };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}
function controllerWith({ remove = () => ({ ok: true }), notice = null } = {}) {
  const calls = { removed: [], offered: [] };
  const controller = createController({
    bookings: () => ({ remove: (id) => { calls.removed.push(id); return remove(id); }, findById: (id) => ({ id: Number(id), kind: 'booking' }) }),
    scheduling: () => ({}),
    planningCards: () => ({}),
    reservations: {},
    cancellation: (id) => { calls.offered.push(id); return notice; },
  });
  return { controller, calls };
}

test('rule 10 — the booking payload says whether the notice is offered, and to whom', () => {
  const offered = controllerWith({ notice: { to: 'marie@example.test' } });
  const res = reply();
  offered.controller.getOne({ params: { id: '5' }, user: { role: 'admin' } }, res);
  assert.deepEqual(res.body.cancellationMail, { offered: true, to: 'marie@example.test' });
  const none = reply();
  controllerWith().controller.getOne({ params: { id: '5' }, user: { role: 'admin' } }, none);
  assert.deepEqual(none.body.cancellationMail, { offered: false, to: '' });
});

test('rules 10-11 — unticked (or absent) sends nothing and does not even read the facts; ticked deletes first, then sends', async () => {
  const order = [];
  const notice = { to: 'marie@example.test', send: async () => { order.push('mail'); return { sent: true }; } };
  const unticked = controllerWith({ notice, remove: () => { order.push('delete'); return { ok: true }; } });
  const a = reply();
  await unticked.controller.remove({ params: { id: '5' }, body: {} }, a);
  assert.deepEqual([a.body, unticked.calls.offered, order], [{ ok: true, mail: { sent: false } }, [], ['delete']]);
  order.length = 0;
  const ticked = controllerWith({ notice, remove: () => { order.push('delete'); return { ok: true }; } });
  const b = reply();
  await ticked.controller.remove({ params: { id: '5' }, body: { notifyClient: true } }, b);
  assert.deepEqual([b.body, order], [{ ok: true, mail: { sent: true } }, ['delete', 'mail']]);
});

test('rule 10 — a mail that fails never undoes the deletion: ok, mail not sent, the warning told to the operator', async () => {
  const notice = { to: 'marie@example.test', send: async () => { throw new Error('connect ETIMEDOUT'); } };
  const { controller } = controllerWith({ notice });
  const res = reply();
  await controller.remove({ params: { id: '5' }, body: { notifyClient: true } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, mail: { sent: false, warning: 'Séance supprimée, mais le mail n’est pas parti.' } });
});

test('rule 10 — a template switched off is told, a deletion refused sends nothing', async () => {
  const off = controllerWith({ notice: { to: 'a@b.test', send: async () => ({ sent: false, skipped: 'disabled' }) } });
  const res = reply();
  await off.controller.remove({ params: { id: '5' }, body: { notifyClient: true } }, res);
  assert.equal(res.body.mail.sent, false);
  assert.match(res.body.mail.warning, /désactivé/);
  let mailed = false;
  const refused = controllerWith({ notice: { to: 'a@b.test', send: async () => { mailed = true; } }, remove: () => ({ error: 'Séance payée.', status: 409, code: 'BOOKING_PAID' }) });
  const no = reply();
  await refused.controller.remove({ params: { id: '5' }, body: { notifyClient: true } }, no);
  assert.deepEqual([no.statusCode, mailed], [409, false]);
});
