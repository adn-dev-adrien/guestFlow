// specs/guest-app/guest-app-link-email.md — « Envoyer par e-mail » of the « Mon séjour » / « Mon bain » QR: one seeded manual template « Lien de l’application »
// (rules 1-2), the stay send and its `email_log` row (rules 3, 5, 7), the bath send and its outside-stay log row (rules 4, 7), the refusals (rule 6).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const { db, freshProperty, addStay, inDays } = require('./datesTakenFixture');
const templatesModel = require('../domains/emails/models/emailTemplatesModel');
const logModel = require('../domains/emails/models/emailLogModel');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['guest-app', 'hourly-resources'])) return;

const { sendStayAppLink } = require('../domains/emails/utils/guestAppLinkMail');
const { DEFAULT_TEMPLATES, EVENT_TRIGGERED_STABLE_KEYS, pluginsOfTemplate } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { VARIABLES, templateAllowed } = require('../domains/emails/utils/templateTokens');
const { renderLikeCore } = require('./outsideMailFixtures');
const { buildStayLinksController } = require('../plugins/guest-app/controllers/stayLinksController');
const { buildBathAdminController } = require('../plugins/guest-app/controllers/bathAdminController');

const KEY = 'guest_app_link';
const URL_OF_STAY = 'https://sejour.example.test/s/ABCDEFGHIJKLMNOPQRSTUV';

const outbox = [];
const smtp = { fail: null };
const emailServiceFactory = () => ({
  send: async (message) => {
    if (smtp.fail) throw smtp.fail;
    outbox.push(message);
    return { messageId: 'm1' };
  },
});
// « Renvoyer » reaches the service through the handlers index.js declares with `ctx.mail.onResend(kind, …)` — `plugins/hourly-resources/tests/session-app-link-resend.unit.test.js` drives the real ones.
// Here the same two handlers, as index.js writes them, over a service built from fakes.
function registeredResend(service) {
  const wired = { 'session-booking': (args) => service.resendConfirmation(args), 'guest-app-link': (args) => service.resendAppLink(args) };
  return (args) => wired[args.mailKey.split(':')[0]](args);
}
const stayMail = (reservationId, appUrl = URL_OF_STAY) => sendStayAppLink({ database: db, reservationId, appUrl, deps: { emailServiceFactory } });
const newStay = () => addStay({ propertyId: freshProperty(), start: inDays(20), end: inDays(23) });
const textOf = (message) => String(message.text || '');

test('rule 1 — seeded FR and EN, named « Lien de l’application », manual, enabled, kept out of every queue and cron', () => {
  const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY);
  assert.ok(shipped);
  assert.deepEqual([shipped.name, shipped.sendMode, shipped.enabled], ['Lien de l\'application', 'manual', true]);
  const row = templatesModel.findByStableKey(KEY);
  assert.ok(row, 'seeded at boot');
  assert.deepEqual([row.sendMode, Number(row.enabled)], ['manual', 1]);
  assert.ok(row.subjectEn && row.bodyEn);
  assert.ok(EVENT_TRIGGERED_STABLE_KEYS.includes(KEY), 'the date-driven queue never lists it');
  const id = addStay({ propertyId: freshProperty(), start: inDays(0), end: inDays(3) });
  const own = templatesModel.findByStableKey(KEY);
  db.prepare("UPDATE email_templates SET anchor = 'start', dayOffset = 0 WHERE id = ?").run(own.id);
  const manual = db.prepare("SELECT id FROM email_templates WHERE sendMode = 'manual' AND anchor = 'start' AND stableKey != ? AND enabled = 1 LIMIT 1").get(KEY);
  const pending = logModel.listPending({ today: inDays(0), lookbackDays: 7 }).filter((p) => p.reservationId === id);
  assert.equal(pending.some((p) => p.templateId === own.id), false, 'even anchored on the arrival, the queue never proposes it');
  assert.ok(manual, 'control: the queue does propose the date-driven manual templates of that stay');
  assert.ok(pending.some((p) => p.templateId === manual.id));
  db.prepare("UPDATE email_templates SET anchor = 'appLink' WHERE id = ?").run(own.id);
  assert.deepEqual(pluginsOfTemplate(KEY), ['guest-app', 'hourly-resources']);
});

test('rule 1 — the default text names no app, and both sides carry the link and the first name', () => {
  const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY);
  [shipped.body, shipped.bodyEn].forEach((body) => {
    assert.ok(body.includes('{{appUrl}}') && body.includes('{{clientFirstName}}'));
    assert.equal(/Mon séjour|Mon bain/.test(body), false);
  });
  assert.equal(shipped.subject, 'Le lien de votre application');
  assert.equal(shipped.subjectEn, 'The link to your app');
});

test('rule 2 — `appUrl` is declared for this template only', () => {
  const entries = VARIABLES.filter((v) => v.name === 'appUrl');
  assert.deepEqual(entries.map((v) => v.templates), [[KEY]]);
  assert.ok(templateAllowed(KEY).tokens.includes('appUrl'));
  assert.equal(templateAllowed('visit_payment_request').tokens.includes('appUrl'), false, 'another template of no stay does not read it');
});

test('rules 3, 5, 7 — a stay send renders the link and the first name in French and logs in email_log for the reservation', async () => {
  outbox.length = 0;
  const id = newStay();
  const done = await stayMail(id);
  assert.deepEqual([done.sent, done.recipientEmail], [true, 'lina@example.test']);
  assert.equal(outbox.length, 1);
  assert.ok(textOf(outbox[0]).includes(URL_OF_STAY));
  assert.ok(textOf(outbox[0]).includes('Bonjour Lina,'));
  assert.equal(outbox[0].subject, 'Le lien de votre application');
  const rows = db.prepare('SELECT status, recipientEmail, reservationId FROM email_log WHERE reservationId = ? AND templateId = ?').all(id, templatesModel.findByStableKey(KEY).id);
  assert.deepEqual(rows.map((r) => [r.status, r.recipientEmail]), [['sent', 'lina@example.test']]);
});

test('rule 5 — sending again sends again, with no « already sent » guard', async () => {
  outbox.length = 0;
  const id = newStay();
  await stayMail(id);
  await stayMail(id);
  assert.equal(outbox.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM email_log WHERE reservationId = ? AND status = ?').get(id, 'sent').n, 2);
});

test('rule 2 — a regenerated link is the one sent', async () => {
  outbox.length = 0;
  const id = newStay();
  await stayMail(id, 'https://sejour.example.test/s/OLDOLDOLDOLDOLDOLDOLDO');
  await stayMail(id, 'https://sejour.example.test/s/NEWNEWNEWNEWNEWNEWNEWN');
  assert.ok(textOf(outbox[1]).includes('/s/NEWNEW') && !textOf(outbox[1]).includes('/s/OLDOLD'));
});

test('rules 1, 3 — the client’s mail language picks the English side', async () => {
  outbox.length = 0;
  const id = newStay();
  db.prepare("UPDATE clients SET emailLanguage = 'en' WHERE id = 1").run();
  try {
    await stayMail(id);
  } finally {
    db.prepare("UPDATE clients SET emailLanguage = 'fr' WHERE id = 1").run();
  }
  assert.equal(outbox[0].subject, 'The link to your app');
  assert.ok(textOf(outbox[0]).includes('Hello Lina,') && textOf(outbox[0]).includes(URL_OF_STAY));
});

test('rule 6 — template switched off, no address and an SMTP failure leave the stay unsent', async () => {
  outbox.length = 0;
  const id = newStay();
  const id2 = templatesModel.findByStableKey(KEY).id;
  db.prepare('UPDATE email_templates SET enabled = 0 WHERE id = ?').run(id2);
  try {
    assert.deepEqual(await stayMail(id), { sent: false, reason: 'no-template' });
  } finally {
    db.prepare('UPDATE email_templates SET enabled = 1 WHERE id = ?').run(id2);
  }
  smtp.fail = new Error('connection refused');
  try {
    const failed = await stayMail(id);
    assert.deepEqual([failed.sent, failed.reason], [false, 'connection refused']);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE reservationId = ? AND status = 'failed'").get(id).n, 1);
  } finally {
    smtp.fail = null;
  }
  assert.equal(outbox.length, 0);
});

// ── The stay route: refusals and answers, with a stand-in for the core mail.
function stayController({ email = 'lina@example.test', sent = { sent: true }, stay = { id: 5, kind: 'reservation', propertyId: 1, startDate: '2099-07-06', endDate: '2099-07-09' } } = {}) {
  const calls = [];
  const state = { token: 'OLD' };
  const controller = buildStayLinksController({
    stayLinks: () => ({
      ensure: () => ({ token: state.token, createdAt: 'x' }), clientEmail: () => email, clientHasEmail: () => Boolean(email),
    }),
    stays: () => ({ byId: () => stay }),
    lodgings: () => ({ findEnabled: () => ({ propertyId: 1 }) }),
    sessions: () => ({}),
    guestHost: () => 'sejour.example.test',
    now: () => new Date('2099-07-07T10:00:00Z'),
    sendAppLink: async (args) => { calls.push(args); return typeof sent === 'function' ? sent(args) : sent; },
  });
  return { controller, calls, state };
}
const post = async (controller) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let failure = null;
  await controller.send({ params: { id: '5' } }, res, (error) => { failure = error; });
  return { res, failure };
};

test('rules 3, 5 — the stay route sends the link the QR shows and answers the address', async () => {
  const { controller, calls, state } = stayController();
  assert.deepEqual((await post(controller)).res.body, { email: 'lina@example.test' });
  state.token = 'NEWNEWNEWNEWNEWNEWNEWN';
  await post(controller);
  assert.match(calls[0].appUrl, /\/s\/OLD$/);
  assert.match(calls[1].appUrl, /\/s\/NEWNEWNEWNEWNEWNEWNEWN$/, 'the regenerated link is the one sent');
  assert.equal(calls[1].reservationId, 5);
});

test('rule 6 — the stay route refuses in words: no address, template off, SMTP failure; sends nothing without an address', async () => {
  const noEmail = stayController({ email: '' });
  const refused = await post(noEmail.controller);
  assert.deepEqual([refused.res.statusCode, refused.res.body.code, refused.res.body.error], [409, 'NO_EMAIL', 'Ce client n’a pas d’adresse e-mail.']);
  assert.equal(noEmail.calls.length, 0);
  const off = await post(stayController({ sent: { sent: false, reason: 'no-template' } }).controller);
  assert.deepEqual([off.res.statusCode, off.res.body.code, off.res.body.error], [409, 'TEMPLATE_DISABLED', 'Le modèle « Lien de l’application » est désactivé.']);
  const smtpDown = await post(stayController({ sent: { sent: false, reason: 'EMAIL_NOT_CONFIGURED' } }).controller);
  assert.deepEqual([smtpDown.res.statusCode, smtpDown.res.body.code], [502, 'SEND_FAILED']);
  const cancelled = await post(stayController({ stay: { id: 5, kind: 'devis' } }).controller);
  assert.equal(cancelled.res.statusCode, 409, 'a link that is unavailable cannot be sent');
});

// ── The bath: the hourly-resources service sends the template with the session link and records it.
test('rules 4, 7 — a bath send carries the session link, goes out in the client’s language and is recorded with a working « Renvoyer »', async () => {
  const { createPublicSessionService } = require('../plugins/hourly-resources/publicSessionService');
  const sent = [];
  let link = 'https://bain.example.test/b/OLDOLDOLDOLDOLDOLDOLDO';
  const booking = {
    bookingId: 9, resourceId: 3, date: '2099-07-08', start: '17:00', end: '18:00', people: 2, firstName: 'Léa', clientEmail: 'lea@example.test', language: 'en',
  };
  const fakeDb = { prepare: () => ({ get: () => ({ saleRef: 'standalone:41' }) }) };
  const disabled = { value: false };
  const service = createPublicSessionService({
    db: fakeDb,
    offer: { sessionOf: () => booking },
    orders: {},
    terms: {},
    payments: {},
    engine: {},
    suggest: () => [],
    notify: () => {},
    sendTemplate: async (mail) => {
      if (disabled.value) return { sent: false, skipped: 'disabled' };
      sent.push(renderLikeCore(mail));
      return { sent: true };
    },
    address: () => '',
    companyName: () => 'Solio',
    basketSource: 'x',
    appUrlOf: () => link,
  });
  await service.sendAppLink({ bookingId: 9, to: 'lea@example.test' });
  assert.equal(sent[0].stableKey, KEY);
  assert.equal(sent[0].lang, 'en');
  assert.ok(sent[0].text.includes('Hello Léa,') && sent[0].text.includes('/b/OLDOLD'));
  assert.deepEqual(
    [sent[0].record.kind, sent[0].record.label, sent[0].record.mailKey, sent[0].record.saleId, sent[0].record.ficheUrl],
    ['guest-app-link', 'Lien de l’application', 'guest-app-link:9', 41, '/passages/9'],
  );
  link = 'https://bain.example.test/b/NEWNEWNEWNEWNEWNEWNEWN';
  const resend = registeredResend(service);
  await resend({ mailKey: 'guest-app-link:9', to: 'lea@example.test' });
  assert.ok(sent[1].text.includes('/b/NEWNEW'), '« Renvoyer » sends the link as it stands');
  disabled.value = true;
  await assert.rejects(resend({ mailKey: 'guest-app-link:9', to: 'lea@example.test' }), { refused: true, message: 'Le modèle de l’e-mail est désactivé.' });
  link = '';
  await assert.rejects(service.sendAppLink({ bookingId: 9, to: 'lea@example.test' }), { refused: true });
});

test('rule 6 — the bath route refuses a booking with no address and sends nothing', async () => {
  const calls = [];
  const controller = buildBathAdminController({
    bathSpaces: () => ({ findEnabled: () => ({ resourceId: 7 }) }),
    sessionLinks: () => ({}),
    access: () => ({ sessionOf: () => ({ resourceId: 7, clientEmail: '' }) }),
    guestHost: () => 'https://bain.example.test',
    mediaPath: () => null,
    mediaExists: () => true,
    sendAppLink: async (args) => { calls.push(args); return { sent: true }; },
    now: () => new Date(),
  });
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await controller.send({ params: { id: '3' } }, res, () => {});
  assert.deepEqual([res.statusCode, res.body.code, calls.length], [409, 'NO_EMAIL', 0]);
});

// ── Rule 2bis — `{{appOccasion}}`: what the link is for, with its date, in the mail's language.
const { stayOccasion, sessionOccasion } = require('../domains/emails/utils/guestAppLinkMail');

test('rule 2bis — the token is declared for this template only and both seeded sides open with it', () => {
  assert.deepEqual(VARIABLES.filter((v) => v.name === 'appOccasion').map((v) => v.templates), [[KEY]]);
  assert.equal(templateAllowed('visit_payment_request').tokens.includes('appOccasion'), false);
  const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY);
  assert.ok(shipped.body.includes('Pour {{appOccasion}}, voici le lien de votre application, rien que pour vous :'));
  assert.ok(shipped.bodyEn.includes('For {{appOccasion}}, here is the link to your own app:'));
});

test('rule 2bis — the words of a stay and of a session, in French and in English', () => {
  assert.equal(stayOccasion('2026-12-12', '2026-12-15', 'fr'), 'votre séjour du samedi 12 au mardi 15 décembre'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
  assert.equal(stayOccasion('2026-12-12', '2026-12-15', 'en'), 'your stay from Saturday 12 to Tuesday 15 December'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
  assert.equal(stayOccasion('2026-11-28', '2026-12-02', 'fr'), 'votre séjour du samedi 28 novembre au mercredi 2 décembre'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
  assert.equal(stayOccasion('2026-12-30', '2027-01-02', 'en'), 'your stay from Wednesday 30 December 2026 to Saturday 2 January 2027'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
  assert.equal(sessionOccasion('2026-12-12', '18:00', '20:00', 'fr'), 'votre séance du samedi 12 décembre, de 18 h à 20 h'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
  assert.equal(sessionOccasion('2026-12-12', '18:00', '20:00', 'en'), 'your session on Saturday 12 December, from 6 pm to 8 pm'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
  assert.equal(sessionOccasion('2026-12-12', '18:30', '20:00', 'fr'), 'votre séance du samedi 12 décembre, de 18 h 30 à 20 h'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
  assert.equal(sessionOccasion('2026-12-12', '18:30', '20:00', 'en'), 'your session on Saturday 12 December, from 6:30 pm to 8 pm'); // date-literal-ok: a fixed day names its weekday; nothing compares it with today
});

test('rule 2bis — a stay mail says the dates of the stay in the client’s language', async () => {
  outbox.length = 0;
  const id = addStay({ propertyId: freshProperty(), start: '2099-12-12', end: '2099-12-15' });
  await stayMail(id);
  assert.match(textOf(outbox[0]), /Pour votre séjour du \w+ 12 au \w+ 15 décembre, voici le lien/);
  db.prepare("UPDATE clients SET emailLanguage = 'en' WHERE id = 1").run();
  try {
    await stayMail(id);
  } finally {
    db.prepare("UPDATE clients SET emailLanguage = 'fr' WHERE id = 1").run();
  }
  assert.match(textOf(outbox[1]), /For your stay from \w+ 12 to \w+ 15 December, here is the link/);
});

test('rule 2bis — a bath mail says the session’s day and hours in the booking’s language', async () => {
  const { createPublicSessionService } = require('../plugins/hourly-resources/publicSessionService');
  const sent = [];
  const make = (language) => createPublicSessionService({
    db: { prepare: () => ({ get: () => ({ saleRef: 'standalone:41' }) }) },
    offer: { sessionOf: () => ({ bookingId: 9, date: '2026-12-12', start: '18:00', end: '20:00', firstName: 'Léa', language }) }, // date-literal-ok: a fixed day names its weekday; nothing compares it with today
    orders: {}, terms: {}, payments: {}, engine: {}, suggest: () => [], notify: () => {},
    sendTemplate: async (mail) => { sent.push(renderLikeCore(mail)); return { sent: true }; },
    address: () => '', companyName: () => 'Solio', basketSource: 'x', appUrlOf: () => 'https://bain.example.test/b/ABCDEFGHIJKLMNOPQRSTUV',
  });
  await make('fr').sendAppLink({ bookingId: 9, to: 'lea@example.test' });
  await make('en').sendAppLink({ bookingId: 9, to: 'lea@example.test' });
  assert.ok(sent[0].text.includes('Pour votre séance du samedi 12 décembre, de 18 h à 20 h, voici le lien'));
  assert.ok(sent[1].text.includes('For your session on Saturday 12 December, from 6 pm to 8 pm, here is the link'));
});

// ── Rule 7 — « Renvoyer » of the history.
test('rule 7 — an old row `session-booking:booking-<id>` is sent again as the link mail, with the session’s day and hours; a session that is gone is refused in the owner’s words', async () => {
  const { createPublicSessionService } = require('../plugins/hourly-resources/publicSessionService');
  const sent = [];
  const service = createPublicSessionService({
    db: { prepare: () => ({ get: () => ({ saleRef: 'standalone:41' }) }) },
    offer: { sessionOf: (id) => (id === 12 ? { bookingId: 12, date: '2026-12-12', start: '18:30', end: '20:00', firstName: 'Léa', language: 'fr' } : null) }, // date-literal-ok: a fixed day names its weekday; nothing compares it with today
    orders: {}, terms: {}, payments: {}, engine: {}, suggest: () => [], notify: () => {},
    sendTemplate: async (mail) => { sent.push({ ...renderLikeCore(mail), onEnglishMissing: mail.onEnglishMissing }); return { sent: true }; },
    address: () => '', companyName: () => 'Solio', basketSource: 'x', appUrlOf: () => 'https://bain.example.test/b/ABCDEFGHIJKLMNOPQRSTUV',
  });
  await service.resendConfirmation({ mailKey: 'session-booking:booking-12', to: 'lea@example.test' });
  assert.equal(sent[0].stableKey, KEY);
  assert.ok(sent[0].text.includes('votre séance du samedi 12 décembre, de 18 h 30 à 20 h'));
  assert.equal(sent[0].record.mailKey, 'guest-app-link:12');
  await assert.rejects(service.resendConfirmation({ mailKey: 'session-booking:booking-13', to: 'lea@example.test' }), { refused: true, message: 'La séance n’existe plus.' });
});

// ── Rule 2 — the names this template reads are the ones both sends supply.
test('rule 2 — « Lien de l’application » offers and accepts only what the stay send and the bath send both supply', () => {
  const { chipsForTemplate } = require('../domains/emails/utils/templateTokens');
  const allowed = templateAllowed(KEY);
  ['clientFirstName', 'companyName', 'appUrl', 'appOccasion', 'companyPhone', 'senderName'].forEach((name) => assert.ok(allowed.tokens.includes(name), name));
  ['propertyName', 'clientLastName', 'stayAppUrl', 'sessionAppUrl', 'paymentLink', 'startDate'].forEach((name) => assert.equal(allowed.tokens.includes(name), false, name));
  assert.deepEqual(allowed.flags, ['hasCompanyPhone', 'appHasGate', 'appHasShop'], 'the two conditions the app\'s modules decide; the bath send leaves them off');
  const chips = chipsForTemplate(templatesModel.findByStableKey(KEY));
  assert.deepEqual(chips.variables.map((v) => v.name).sort(), ['appOccasion', 'appUrl', 'clientFirstName', 'companyName', 'companyPhone', 'senderName']);
});

test('rule 2 — every name the template may use is supplied by the bath send too', async () => {
  const { createPublicSessionService } = require('../plugins/hourly-resources/publicSessionService');
  const { renderOutsideMail } = require('../domains/emails/utils/outsideMailTemplates');
  const sent = [];
  const service = createPublicSessionService({
    db: { prepare: () => ({ get: () => ({ saleRef: 'standalone:41' }) }) },
    offer: { sessionOf: () => ({ bookingId: 9, date: '2026-12-12', start: '18:00', end: '20:00', firstName: 'Léa', language: 'fr' }) }, // date-literal-ok: a fixed day names its weekday; nothing compares it with today
    orders: {}, terms: {}, payments: {}, engine: {}, suggest: () => [], notify: () => {},
    sendTemplate: async (mail) => { sent.push(mail); return { sent: true }; },
    address: () => '', companyName: () => 'Solio', basketSource: 'x', appUrlOf: () => 'https://bain.example.test/b/ABCDEFGHIJKLMNOPQRSTUV',
  });
  await service.sendAppLink({ bookingId: 9, to: 'lea@example.test' });
  const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY);
  const rendered = renderOutsideMail({ ...shipped, body: Object.keys(Object.fromEntries(templateAllowed(KEY).tokens.map((n) => [n, 1]))).map((n) => `{{${n}}}`).join('|') }, {
    lang: 'fr', vars: sent[0].vars, flags: sent[0].flags, settings: { companyPhone: '0102030405', companyName: 'Solio' },
  });
  const empty = templateAllowed(KEY).tokens.filter((name) => rendered.vars[name] === undefined || rendered.vars[name] === '');
  assert.deepEqual(empty, [], 'a token the bath leaves empty would read as a hole in the mail');
});

// ── Rules 5, 6 — the bath route answers the stay route's codes for the same refusals.
test('rule 6 — the bath route answers 502 SEND_FAILED for a transport failure, 409 ENGLISH_MISSING, LINK_REFUSED for an ineligible booking; a programming error goes to the handler', async () => {
  const run = async ({ access = () => ({ sessionOf: () => ({ resourceId: 7, clientEmail: 'lea@example.test' }) }), sendAppLink }) => {
    const controller = buildBathAdminController({
      bathSpaces: () => ({ findEnabled: () => ({ resourceId: 7 }) }), sessionLinks: () => ({}), access, guestHost: () => 'https://bain.example.test', mediaPath: () => null, mediaExists: () => true, sendAppLink, now: () => new Date(),
    });
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let failure = null;
    await controller.send({ params: { id: '3' } }, res, (error) => { failure = error; });
    return { res, failure };
  };
  const auth = await run({ sendAppLink: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 }); } });
  assert.deepEqual([auth.res.statusCode, auth.res.body.code, auth.failure], [502, 'SEND_FAILED', null]);
  assert.equal(auth.res.body.error, 'L’e-mail n’a pas pu partir : le serveur d’e-mails a refusé le message.');
  const notConfigured = await run({ sendAppLink: async () => { throw Object.assign(new Error('x'), { code: 'EMAIL_NOT_CONFIGURED' }); } });
  assert.equal(notConfigured.res.body.error, 'L’e-mail n’a pas pu partir : le serveur d’e-mails n’est pas configuré.');
  const english = await run({ sendAppLink: async () => { throw Object.assign(new Error('ENGLISH_VERSION_MISSING'), { code: 'ENGLISH_VERSION_MISSING' }); } });
  assert.deepEqual([english.res.statusCode, english.res.body.code], [409, 'ENGLISH_MISSING']);
  const bug = await run({ sendAppLink: async () => { throw new TypeError('x is not a function'); } });
  assert.equal(bug.failure.message, 'x is not a function');
  const gone = await run({ access: () => ({ sessionOf: () => null }), sendAppLink: async () => ({ sent: true }) });
  assert.deepEqual([gone.res.statusCode, gone.res.body.code], [404, 'LINK_REFUSED']);
});

test('rule 6 — the stay route answers the same code for a missing English version', async () => {
  const done = await post(stayController({ sent: { sent: false, reason: 'ENGLISH_VERSION_MISSING' } }).controller);
  assert.deepEqual([done.res.statusCode, done.res.body.code], [409, 'ENGLISH_MISSING']);
  assert.equal(done.res.body.error, 'La version anglaise du modèle « Lien de l’application » est manquante.');
});

test('rule 5 — the bath send refuses when the template has no English version, like the stay send', async () => {
  const { createPublicSessionService } = require('../plugins/hourly-resources/publicSessionService');
  let asked = null;
  const service = createPublicSessionService({
    db: { prepare: () => ({ get: () => ({ saleRef: 'standalone:41' }) }) },
    offer: { sessionOf: () => ({ bookingId: 9, date: '2026-12-12', start: '18:00', end: '20:00', firstName: 'Léa', language: 'en' }) }, // date-literal-ok: a fixed day names its weekday; nothing compares it with today
    orders: {}, terms: {}, payments: {}, engine: {}, suggest: () => [], notify: () => {},
    sendTemplate: async (mail) => { asked = mail.onEnglishMissing; return { sent: true }; },
    address: () => '', companyName: () => 'Solio', basketSource: 'x', appUrlOf: () => 'https://bain.example.test/b/ABCDEFGHIJKLMNOPQRSTUV',
  });
  await service.sendAppLink({ bookingId: 9, to: 'lea@example.test' });
  assert.equal(asked, 'refuse');
  const core = require('../domains/emails/utils/outsideMailTemplates');
  const noEnglish = { ...DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY), subjectEn: '', bodyEn: '' };
  assert.equal(core.renderOutsideMail(noEnglish, { lang: 'en', onEnglishMissing: 'refuse' }).englishMissing, true, 'the core reports it, and `sendTemplate` throws ENGLISH_VERSION_MISSING on « refuse »');
});
