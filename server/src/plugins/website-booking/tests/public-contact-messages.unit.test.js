require('./isolatedDb');
// specs/site/site-welcome-badges-groups-contact.md rules 21, 28-31, 33 — POST /public/v1/contact-messages:
// the bounds of the form, the proof and the limits in front of it, the e-mail (Reply-To the visitor, the
// subject of rule 30) that is the only copy, `503 CONTACT_UNAVAILABLE` when it cannot leave, and a per-e-mail
// count that keeps a keyed hash and a time, never the address.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const API_KEY = 'contact-test-key';
process.env.PUBLIC_API_KEY = API_KEY;
process.env.PUBLIC_API_RATELIMIT_MAX = '1000';
process.env.PUBLIC_REQUEST_CHALLENGE_SECRET = 'test-secret';

const db = require('../../../database');
const challenge = require('../challenge');
const store = require('../requestStore');
const settings = require('../settings');
const contact = require('../contactMessages');
const licence = require('../../../domains/settings/utils/licence');
const notificationModule = require('../../../domains/emails/utils/notificationService');
const { buildNotificationService } = notificationModule;

let lastSeen = '';
settings.termsSettings = () => ({ requireTermsAcceptance: false, lastSeenPluginVersion: lastSeen });
settings.recordPluginVersion = () => {};
settings.proofEnforcedSince = () => '';
settings.markProofEnforced = () => {};

const realNow = Date.now;
// date-literal-ok: the clock this file pins (Date.now below); only the 24-hour window is measured from it
let clock = Date.parse('2027-03-01T10:00:00Z');
Date.now = () => clock;
test.after(() => { Date.now = realNow; });

store.ensureTables();
const reset = () => db.exec('DELETE FROM public_contact_log; DELETE FROM public_request_log; DELETE FROM public_request_challenges_used;');

// date-literal-ok: the « today » handed to contact.validate(), a pure function; nothing compares it with the calendar
const TODAY = '2026-11-30';
const good = (over = {}) => ({
  subject: 'question', firstName: 'Camille', lastName: 'Martin', email: 'camille@example.com', phone: '', message: 'Bonjour, une question.',
  ...over,
});

// ── rule 21, 28 — the bounds ─────────────────────────────────────────────────────────────────────

test('rules 21, 28: a complete question is accepted; names, e-mail, phone and message are bounded', () => {
  assert.equal(contact.validate(good(), { todayIso: TODAY }).ok, true);
  const refused = (over) => contact.validate(good(over), { todayIso: TODAY }).errors.map((e) => e.field);
  assert.deepEqual(refused({ firstName: '' }), ['firstName']);
  assert.deepEqual(refused({ lastName: 'x'.repeat(81) }), ['lastName'], '80 characters at most');
  assert.equal(contact.validate(good({ firstName: 'x'.repeat(80) }), { todayIso: TODAY }).ok, true);
  assert.deepEqual(refused({ firstName: '<b>Jo</b>' }), ['firstName']);
  assert.deepEqual(refused({ email: 'jo@' }), ['email']);
  assert.deepEqual(refused({ email: '' }), ['email']);
  assert.deepEqual(refused({ phone: '12' }), ['phone'], '8 characters at least');
  assert.deepEqual(refused({ phone: '06 12 34 56 78 \n 99' }), ['phone'], 'no line break');
  assert.deepEqual(refused({ phone: '0'.repeat(21) }), ['phone'], '20 characters at most');
  assert.equal(contact.validate(good({ phone: '+33 (0)6.12-34-56-78' }), { todayIso: TODAY }).ok, true);
  assert.deepEqual(refused({ message: 'a' }), ['message'], '2 characters at least');
  assert.deepEqual(refused({ message: 'a'.repeat(2001) }), ['message'], '2 000 characters at most');
  assert.equal(contact.validate(good({ message: 'a'.repeat(2000) }), { todayIso: TODAY }).ok, true);
  assert.deepEqual(refused({ subject: 'other' }), ['subject']);
  assert.deepEqual(refused({ message: { toString: 1 } }), ['message'], 'only a string is text');
});

test('rule 21: dates and number of people are judged for a group or the estate', () => {
  const group = (over) => contact.validate(good({ subject: 'group', ...over }), { todayIso: TODAY });
  // date-literal-ok: inputs of the pure validate(), judged against TODAY, not against the calendar
  assert.equal(group({ arrival: '2027-01-02', departure: '2027-01-05', guests: 12 }).ok, true);
  // date-literal-ok: the day before TODAY
  assert.deepEqual(group({ arrival: '2026-11-29' }).errors.map((e) => e.field), ['arrival'], 'arrival not before today');
  assert.equal(group({ arrival: TODAY }).ok, true, 'today itself is allowed');
  // date-literal-ok: same day twice, judged against TODAY
  assert.deepEqual(group({ arrival: '2027-01-05', departure: '2027-01-05' }).errors.map((e) => e.field), ['departure'], 'departure after arrival');
  assert.deepEqual(group({ arrival: '2027-02-30' }).errors.map((e) => e.field), ['arrival']);
  for (const guests of [0, 100, 2.5, 'abc', -1]) assert.deepEqual(group({ guests }).errors.map((e) => e.field), ['guests'], String(guests));
  assert.equal(group({ guests: '26' }).value.guests, 26, 'a numeric string is read');
  assert.equal(group({ guests: 1 }).ok && group({ guests: 99 }).ok, true);
  assert.equal(group({ arrival: '', departure: '', guests: '' }).ok, true, 'all three are optional');
});

test('rule 21: « Une question » never sends dates or a number, even if the form still held them', () => {
  const v = contact.validate(good({ arrival: '2020-01-01', departure: '1999-01-01', guests: 'many' }), { todayIso: TODAY });
  assert.equal(v.ok, true, 'ignored, not judged');
  assert.deepEqual([v.value.arrival, v.value.departure, v.value.guests], ['', '', null]);
  assert.doesNotMatch(contact.buildEmail(v.value, { receivedAtLabel: 'x' }).text, /Arrivée|Départ|Nombre de personnes/);
});

// ── rule 30 — the e-mail ─────────────────────────────────────────────────────────────────────────

test('rule 30: subject « Site — choix — Prénom Nom, N pers., du JJ/MM au JJ/MM », Reply-To the visitor, body complete', () => {
  const v = contact.validate(good({
    // date-literal-ok: inputs of the pure validate() and buildEmail(), today handed as TODAY
    subject: 'group', phone: '06 12 34 56 78', arrival: '2027-01-02', departure: '2027-01-05', guests: 12, message: 'Ligne 1\nLigne 2',
  }), { todayIso: TODAY }).value;
  const mail = contact.buildEmail(v, { lang: 'en', receivedAtLabel: '30/11/2026 11:37' });
  assert.equal(mail.subject, 'Site — Séjour à plusieurs — Camille Martin, 12 pers., du 02/01 au 05/01');
  assert.equal(mail.replyTo, 'camille@example.com');
  for (const line of ['Objet : Séjour à plusieurs', 'Nom : Camille Martin', 'E-mail : camille@example.com', 'Téléphone : 06 12 34 56 78',
    'Arrivée : 02/01/2027', 'Départ : 05/01/2027', 'Nombre de personnes : 12', 'Langue : anglais', 'Reçu le : 30/11/2026 11:37', 'Ligne 1\nLigne 2']) {
    assert.ok(mail.text.includes(line), line);
  }
  const plain = contact.buildEmail(contact.validate(good(), { todayIso: TODAY }).value, { receivedAtLabel: 'x' });
  assert.equal(plain.subject, 'Site — Une question — Camille Martin');
  assert.match(plain.text, /Langue : français/);
  assert.equal(contact.buildEmail(contact.validate(good({ subject: 'estate' }), { todayIso: TODAY }).value, {}).subject,
    'Site — Tout le domaine — Camille Martin');
});

// ── rules 30, 31 — the notification: gates, Reply-To, failure ───────────────────────────────────

function fakeNotifications({ enabled = true, smtp = true, explicitRecipientEmail = 'sophie@domaine.test', failWith = null } = {}) {
  const sent = [];
  const svc = buildNotificationService({
    db,
    settingsModel: {
      notificationSettings: () => ({ enabled, recipientEmail: 'fallback@x.test', explicitRecipientEmail, fromEmail: 'noreply@x.test', publicUrl: '' }),
      smtpConfigured: () => smtp,
      decryptedSmtpSettings: () => ({ host: 'smtp', fromEmail: 'noreply@x.test' }),
    },
    emailServiceFactory: () => ({
      isConfigured: true,
      send: async (m) => { if (failWith) throw failWith; sent.push(m); },
    }),
    logger: { warn() {}, error() {}, info() {} },
  });
  return { svc, sent };
}
const MAIL = { subject: 'Site — Une question — Camille Martin', text: 'corps', replyTo: 'camille@example.com' };

test('rule 30: the e-mail goes to the notification address, Reply-To the visitor', async () => {
  const { svc, sent } = fakeNotifications();
  assert.deepEqual(await svc.notifySiteContactMessage(MAIL), { sent: true });
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].to, sent[0].subject, sent[0].replyTo], ['sophie@domaine.test', MAIL.subject, 'camille@example.com']);
});

test('rule 31: notifications off, SMTP missing, no notification address or a failing send → not sent, with the reason', async () => {
  const cases = [
    [{ enabled: false }, 'disabled'],
    [{ smtp: false }, 'smtp_not_configured'],
    [{ explicitRecipientEmail: '' }, 'no_recipient'],
    [{ failWith: new Error('SMTP down') }, 'error'],
  ];
  for (const [over, skipped] of cases) {
    const { svc, sent } = fakeNotifications(over);
    assert.deepEqual(await svc.notifySiteContactMessage(MAIL), { sent: false, skipped }, skipped);
    assert.equal(sent.length, 0);
  }
});

// ── the controller, behind the real routes ──────────────────────────────────────────────────────

let server;
let baseUrl;
let notifications;
const realNotify = notificationModule.notifySiteContactMessage;
const realIsReadOnly = licence.isReadOnly;

test.before(async () => {
  for (const f of ['../routes/contactMessages', '../routes/bookingRequests', '../routes', '../../../domains/catalogue/utils/rateLimiters']) {
    try { delete require.cache[require.resolve(f)]; } catch { /* not cached */ }
  }
  const mounts = require('../routes').buildPublicMounts();
  const express = require('express');
  const app = express();
  app.use(express.json());
  mounts.forEach(({ path, router }) => app.use(path, router));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  notificationModule.notifySiteContactMessage = realNotify;
  licence.isReadOnly = realIsReadOnly;
  if (server) await new Promise((resolve) => server.close(resolve));
});

test.beforeEach(() => {
  reset();
  lastSeen = '';
  licence.isReadOnly = () => false;
  notifications = fakeNotifications();
  notificationModule.notifySiteContactMessage = notifications.svc.notifySiteContactMessage;
});

let ipCounter = 10;
const freshIp = () => `203.0.113.${(ipCounter += 1)}`;
// A real visitor's proof: a challenge issued to this address, filled in after the minimum time, solved.
function proofFor(ip) {
  let issuedBody;
  require('../controllers/publicChallengeController').issueChallenge({ visitor: { ip, userAgent: 't', pluginVersion: '1.29.0' }, body: {}, query: {} }, {
    set() {}, status() { return this; }, json(b) { issuedBody = b; },
  });
  const c = issuedBody.data;
  clock += challenge.MIN_FILL_MS + 50;
  return { challenge: c, nonce: challenge.solve(c) };
}

async function send(body, { ip = freshIp(), query = '', noProof = false } = {}) {
  if (!noProof && body.challenge === undefined) body = { ...body, ...proofFor(ip) };
  const res = await fetch(`${baseUrl}/public/v1/contact-messages${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${API_KEY}`, 'x-guestflow-visitor-ip': ip, 'x-guestflow-plugin': '1.29.0' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test('rules 28, 30: a valid message answers 201 { received: true } only once the e-mail has left', async () => {
  const r = await send(good({ subject: 'estate', guests: 26, language: 'en' }));
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, { data: { received: true } });
  assert.equal(notifications.sent.length, 1);
  assert.match(notifications.sent[0].text, /Langue : anglais/);
  assert.equal(notifications.sent[0].replyTo, 'camille@example.com');
});

test('rule 28: a refused field answers 422 VALIDATION_FAILED with a sentence in the page language, and sends nothing', async () => {
  const fr = await send(good({ firstName: '', email: 'jo@', message: '' }));
  assert.equal(fr.status, 422);
  assert.equal(fr.body.error.code, 'VALIDATION_FAILED');
  assert.deepEqual(fr.body.error.details.map((d) => d.field), ['firstName', 'email', 'message']);
  assert.equal(fr.body.error.details[0].message, 'Votre prénom, pour qu’on sache à qui l’on écrit.');
  const en = await send(good({ email: 'jo@', language: 'en' }));
  assert.equal(en.body.error.details[0].message, 'This address looks incomplete: please check it, our reply goes there.');
  assert.equal(notifications.sent.length, 0);
});

test('rule 29: the honeypot filled answers 201 and nothing is sent or counted', async () => {
  const r = await send(good({ website: 'http://spam.example' }));
  assert.equal(r.status, 201);
  assert.equal(notifications.sent.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM public_contact_log').get().n, 0);
});

test('rule 31: an e-mail that cannot leave answers 503 CONTACT_UNAVAILABLE, in the page language, and counts nothing', async () => {
  for (const over of [{ enabled: false }, { smtp: false }, { explicitRecipientEmail: '' }, { failWith: new Error('boom') }]) {
    const n = fakeNotifications(over);
    notificationModule.notifySiteContactMessage = n.svc.notifySiteContactMessage;
    const r = await send(good({ language: 'en' }));
    assert.equal(r.status, 503, JSON.stringify(over));
    assert.equal(r.body.error.code, 'CONTACT_UNAVAILABLE');
    assert.match(r.body.error.message, /could not be sent/);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM public_contact_log').get().n, 0, 'a message that did not leave spends no budget');
  notificationModule.notifySiteContactMessage = notifications.svc.notifySiteContactMessage;
  assert.equal((await send(good())).status, 201, 'and once the e-mail can leave, the same message goes through');
});

test('rule 29: 3 messages per normalised e-mail per 24 h; the 4th is refused 429 in the page language', async () => {
  const variants = ['Camille@Example.com', ' camille@example.com ', 'CAMILLE@example.COM'];
  for (const email of variants) assert.equal((await send(good({ email }))).status, 201);
  const fourth = await send(good({ email: 'camille@example.com' }));
  assert.equal(fourth.status, 429);
  assert.equal(fourth.body.error.message, 'Plusieurs messages sont déjà arrivés de cette adresse. Nous vous répondons rapidement.');
  assert.match((await send(good({ language: 'en' }))).body.error.message, /Several messages have already arrived/);
  assert.equal((await send(good({ email: 'someone.else@example.com' }))).status, 201, 'another address is not affected');
  assert.equal(notifications.sent.length, 4);
});

test('rule 31: the log keeps a keyed hash and a time, never the address; rows older than 24 h go on the next write', async () => {
  assert.equal((await send(good({ email: 'camille@example.com' }))).status, 201);
  const rows = db.prepare('SELECT * FROM public_contact_log').all();
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['at', 'emailKey', 'id']);
  assert.match(rows[0].emailKey, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(rows), /camille|example\.com|@/);
  assert.notEqual(rows[0].emailKey, require('crypto').createHash('sha256').update('camille@example.com').digest('hex'), 'keyed, not a bare hash');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%contact%'").all().map((t) => t.name);
  assert.deepEqual(tables, ['public_contact_log'], 'no table holds a message or a name');

  clock += 24 * 60 * 60 * 1000 + 1000;
  assert.equal((await send(good({ email: 'other@example.com' }))).status, 201);
  const after = db.prepare('SELECT COUNT(*) AS n FROM public_contact_log').get().n;
  assert.equal(after, 1, 'the first row is gone, only the new one is left');
  assert.equal((await send(good({ email: 'camille@example.com' }))).status, 201, 'the old count no longer applies');
});

test('rule 29: 5 messages per hour per visitor address; a refused form gives its hit back; each visitor has its own budget', async () => {
  const ip = '198.51.100.7';
  // The proof grows harder with each message from one address (abuse spec rule 4) — tested there. Here only the
  // per-visitor limiter is judged, so the proof log is emptied between sends to keep every proof at the base.
  const at = (body) => { db.exec('DELETE FROM public_request_log'); return send(body, { ip }); };
  for (let i = 0; i < 3; i += 1) assert.equal((await at(good({ email: '' }))).status, 422);
  for (let i = 0; i < 5; i += 1) assert.equal((await at(good({ email: `visitor${i}@example.com` }))).status, 201, `message ${i + 1}`);
  const sixth = await at(good({ email: 'visitor9@example.com' }));
  assert.equal(sixth.status, 429);
  assert.equal(sixth.body.error.code, 'TOO_MANY_REQUESTS');
  assert.equal((await send(good({ email: 'visitor10@example.com' }), { ip: '198.51.100.8' })).status, 201);
});

test('rule 29: the booking request’s proof of work guards it, from the first message — missing, forged and replayed proofs are refused', async () => {
  lastSeen = '';
  assert.equal(require('../controllers/publicChallengeController').proofEnforced(), false, 'the booking latch is not set');
  const missing = await send(good(), { noProof: true });
  assert.equal(missing.status, 403);
  assert.equal(missing.body.error.code, 'CHALLENGE_INVALID');

  const ip = '198.51.100.40';
  const proof = require('../controllers/publicChallengeController');
  const issued = () => {
    let body;
    proof.issueChallenge({ visitor: { ip, userAgent: 't', pluginVersion: '1.29.0' }, body: {}, query: {} }, {
      set() {}, status() { return this; }, json(b) { body = b; },
    });
    return body.data;
  };
  const c = issued();
  clock += challenge.MIN_FILL_MS + 50;
  const forged = await send(good({ challenge: { ...c, difficulty: 0 }, nonce: challenge.solve(c) }), { ip });
  assert.equal(forged.status, 403);
  const ok = await send(good({ challenge: c, nonce: challenge.solve(c) }), { ip });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const replay = await send(good({ challenge: c, nonce: challenge.solve(c) }), { ip });
  assert.equal(replay.status, 403, 'a challenge is spent once');
  assert.equal(notifications.sent.length, 1);
});

test('rule 33: while the instance is read-only the endpoint refuses like the booking request, and sends nothing', async () => {
  licence.isReadOnly = () => true;
  const r = await send(good());
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'BOOKING_UNAVAILABLE');
  assert.equal(notifications.sent.length, 0);
});

test('rule 29: a place is taken before the send, so messages sent at once cannot pass the per-e-mail count together; a failed send gives it back', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const slow = fakeNotifications();
  notificationModule.notifySiteContactMessage = async (mail) => { await gate; return slow.svc.notifySiteContactMessage(mail); };
  const pending = [];
  for (let i = 0; i < 5; i += 1) pending.push(send(good({ email: 'same@example.com' })));
  await new Promise((resolve) => setTimeout(resolve, 200));
  release();
  const statuses = (await Promise.all(pending)).map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 201, 201, 429, 429]);
  assert.equal(slow.sent.length, 3);

  reset();
  notificationModule.notifySiteContactMessage = fakeNotifications({ failWith: new Error('smtp down') }).svc.notifySiteContactMessage;
  assert.equal((await send(good({ email: 'back@example.com' }))).status, 503);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM public_contact_log').get().n, 0, 'the place taken is given back');
});

test('rule 24: a name refused for its characters and a malformed date get their own sentence, not « missing »', async () => {
  const r = await send(good({ firstName: 'Jean2', subject: 'group', arrival: '2026-13-45' }));
  assert.equal(r.status, 422);
  const byField = Object.fromEntries(r.body.error.details.map((d) => [d.field, d.message]));
  assert.equal(byField.firstName, 'Des lettres, des espaces, des traits d’union, des apostrophes ou des points uniquement.');
  assert.equal(byField.arrival, 'Cette date n’est pas valide.');
  const en = await send(good({ lastName: 'Smith (Jr)', language: 'en' }));
  assert.equal(en.body.error.details[0].message, 'Letters, spaces, hyphens, apostrophes or dots only.');
});
