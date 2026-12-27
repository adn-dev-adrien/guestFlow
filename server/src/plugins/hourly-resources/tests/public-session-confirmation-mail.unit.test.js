// specs/emails/outside-stay-email-log.md rules 2, 9-10, 12-13, 19-20 (A) — the confirmation of a session booked on the website: recorded through the core with its fiche, in the language of the page it was
// ordered on (also when the bank answers later and on « Renvoyer »), told to the operator when it fails (no retry follows), silent when the template is switched off, and sent again by its owner.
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
    sent.push(renderLikeCore(mail, { template: behaviour.template }));
    return { sent: true };
  },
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

test('rule 19 — the page\'s language is stored on the order, French by default; the controller reads it from the call', async () => {
  const fr = await order();
  const en = await order({ language: 'en' });
  const unknown = await order({ language: 'de' });
  assert.deepEqual([fr.language, en.language, unknown.language], ['fr', 'en', 'fr']);
  const calls = [];
  const controller = buildPublicSessionController({
    service: { confirm: async (request) => { calls.push(request); return { ok: true, data: {} }; } },
    proof: () => ({ ok: true }),
    respond: { ok() {}, fail() {} },
    siteOrigin: () => 'https://site.example.test',
  });
  await controller.confirm({ body: { start: `${fx.DAY}T20:00`, lang: 'en' }, query: {}, visitor: {} }, { set() {} });
  await controller.confirm({ body: { start: `${fx.DAY}T20:00` }, query: {}, visitor: {} }, { set() {} });
  assert.deepEqual(calls.map((c) => c.language), ['en', 'fr']);
});

test('rules 2, 19 — the confirmation leaves in the order\'s language, recorded with the sale, the fiche and the client; the English reads its own words and amounts', async () => {
  reset();
  const o = await order({ language: 'en' });
  assert.deepEqual(pay(o), { effect: 'session-booked' });
  await settle();
  assert.equal(sent.length, 1);
  const [mail] = sent;
  assert.equal(mail.lang, 'en');
  assert.match(mail.subject, /^Your nordic bath on \w+ \d{1,2} \w+$/);
  assert.match(mail.text, /Your session is booked \(nordic bath\): we look forward to seeing you on/);
  assert.match(mail.text, /, from \d{1,2}(:\d{2})? (am|pm) to \d{1,2}(:\d{2})? (am|pm)\./);
  assert.match(mail.text, /- Guests: 2 people/);
  assert.match(mail.text, /- Paid online: €\d+\.\d{2}\n/);
  assert.match(mail.text, /Address: 1 chemin du Lac/);
  const booked = orders.find(o.ref);
  assert.deepEqual(
    [mail.record.kind, mail.record.label, mail.record.mailKey, mail.record.saleId, mail.record.ficheUrl, mail.record.clientLabel],
    ['session-booking', 'Confirmation de séance', `session-booking:${o.ref}`, booked.saleId, `/passages/${booked.bookingId}`, 'Marie Dupont'],
  );
  assert.match(mail.record.placeLabel, /^Séance du \d{2}\/\d{2}\/\d{4}$/);
  assert.equal(told.length, 0);
});

test('rule 19 — a French order, and an order paid late, keep their language', async () => {
  reset();
  const fr = await order();
  pay(fr);
  const late = await order({ language: 'en' });
  fx.db.prepare("UPDATE resource_session_orders SET heldUntil = '2000-01-01T00:00:00.000Z' WHERE ref = ?").run(late.ref);
  fx.db.prepare("UPDATE resource_booking_holds SET expiresAt = '2000-01-01T00:00:00.000Z' WHERE ref = ?").run(`site-session:${late.ref}`);
  assert.equal(service.lapseDue(), 1);
  assert.deepEqual(pay(late), { effect: 'session-booked' });
  await settle();
  assert.deepEqual(sent.map((m) => m.lang), ['fr', 'en']);
  assert.match(sent[0].subject, /^Votre bain nordique du/);
});

test('rule 13 — a confirmation that cannot leave tells the operator at once, once: no retry follows', async () => {
  reset();
  behaviour.fail = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
  const o = await order();
  pay(o);
  await settle();
  assert.equal(sent.length, 0);
  assert.equal(told.length, 1);
  const [notice] = told;
  assert.deepEqual([notice.channel, notice.title, notice.url], ['online-sales', 'E-mail non envoyé', '/emails/historique?status=failed']);
  assert.match(notice.body, /^Confirmation de séance pour Marie Dupont, .+ — à renvoyer depuis l’historique des e-mails\.$/);
});

test('rule 20 — a template the operator switched off sends nothing and warns nobody', async () => {
  reset();
  behaviour.disabled = true;
  const o = await order();
  assert.deepEqual(pay(o), { effect: 'session-booked' });
  await settle();
  assert.deepEqual([sent.length, told.length], [0, 0]);
});

test('rules 9-10 — « Renvoyer » sends the confirmation again, in the order\'s language, to the address of the row, and refuses what no longer exists', async () => {
  reset();
  const o = await order({ language: 'en' });
  pay(o);
  await settle();
  sent.length = 0;
  await service.resendConfirmation({ mailKey: `session-booking:${o.ref}`, to: 'marie.autre@example.test' });
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].to, sent[0].lang, sent[0].record.mailKey], ['marie.autre@example.test', 'en', `session-booking:${o.ref}`]);
  const refused = (mailKey) => assert.rejects(service.resendConfirmation({ mailKey, to: 'x@example.test' }), (e) => e.refused === true);
  await refused('session-booking:inconnue');
  const held = await order();
  await refused(`session-booking:${held.ref}`);
  const cancelledOrder = orders.find(o.ref);
  fx.db.prepare("UPDATE standalone_sales SET cancelledAt = datetime('now') WHERE id = ?").run(cancelledOrder.saleId);
  await assert.rejects(service.resendConfirmation({ mailKey: `session-booking:${o.ref}`, to: 'x@example.test' }), { message: 'La séance est annulée.' });
  fx.db.prepare('UPDATE standalone_sales SET cancelledAt = NULL WHERE id = ?').run(cancelledOrder.saleId);
  behaviour.disabled = true;
  await assert.rejects(service.resendConfirmation({ mailKey: `session-booking:${o.ref}`, to: 'x@example.test' }), { message: 'Le modèle de l’e-mail est désactivé.' });
  behaviour.disabled = false;
  behaviour.fail = new Error('SMTP down');
  await assert.rejects(service.resendConfirmation({ mailKey: `session-booking:${o.ref}`, to: 'x@example.test' }), (e) => e.refused !== true && /SMTP down/.test(e.message));
});

test('rule 19 — an English order whose template has no English side leaves entirely in French: the facts follow the side the core chose, not the order\'s language', async () => {
  reset();
  const { DEFAULT_TEMPLATES } = require('../../../domains/emails/utils/defaultEmailTemplatesRegistry');
  behaviour.template = { ...DEFAULT_TEMPLATES.find((t) => t.stableKey === 'session_booking_confirmation'), subjectEn: '', bodyEn: '' };
  const o = await order({ language: 'en' });
  pay(o);
  await settle();
  const [mail] = sent;
  assert.equal(mail.lang, 'fr');
  assert.match(mail.text, /Votre séance est réservée \(bain nordique\) : nous vous attendons le/);
  assert.doesNotMatch(mail.text, /Nordic bath|people|Paid online/);
  assert.match(mail.text, /- Personnes : 2 personnes\n/);
});
