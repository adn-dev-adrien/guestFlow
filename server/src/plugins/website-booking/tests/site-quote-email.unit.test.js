require('./isolatedDb');
// specs/emails/site-quote-email.md — the visitor of a website request receives their devis as a PDF, recapped, with the
// link to confirm: the window (rules 2-4), who is mailed or not (5, 8), the attachment (11), the link (14-14f), the
// retries (19-20), the unchanged receipt (22).
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.TZ = 'Europe/Paris';
const db = require('../../../database');
require('../settings').termsSettings = () => ({ requireTermsAcceptance: false });
require('../../../domains/emails/utils/notificationService').notifyNewSiteDevis = async () => {};
const bookingCtl = require('../controllers/publicBookingRequestController');
const quoteMail = require('../quoteMail');
const siteQuote = require('../../../domains/emails/utils/siteQuoteMail');
const paymentProviders = require('../../../domains/payments/utils/paymentProviders');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const emailTemplatesModel = require('../../../domains/emails/models/emailTemplatesModel');
const emailLogModel = require('../../../domains/emails/models/emailLogModel');
const emailManualQueueModel = require('../../../domains/emails/models/emailManualQueueModel');
const settingsModel = require('../../../domains/settings/models/settingsModel');
const { DEFAULT_TEMPLATES, EVENT_TRIGGERED_STABLE_KEYS, PAYMENT_STABLE_KEYS } = require('../../../domains/emails/utils/defaultEmailTemplatesRegistry');
const { templateAutoSends, stableKeyAutoSends } = require('../../../domains/emails/utils/autoSendPolicy');
const { templateAllowed, tokenError } = require('../../../domains/emails/utils/templateTokens');
const { buildController } = require('../../../domains/emails/controllers/emailsController');
const { todayIso } = require('../../../shared/localDate');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const day = (n) => new Date(Date.parse(`${todayIso()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

db.prepare('UPDATE app_settings SET directDepositEnabled = 1 WHERE id = 1').run();
const pid = Number(db.prepare("INSERT INTO properties (name, nameArticle, maxGuests, depositEnabled, balanceDaysBefore, defaultCheckIn, defaultCheckOut) VALUES ('Gîte', 'au', 6, 1, 30, '16:00', '10:00')").run().lastInsertRowid);
db.prepare('INSERT INTO pricing_rules (propertyId, label, pricePerNight, dateRanges, minNights) VALUES (?, ?, 100, ?, 1)')
  .run(pid, 'An', JSON.stringify([{ startDate: day(-1), endDate: day(400) }]));

let seq = 0;
const nextStay = () => { seq += 1; return { startDate: day(60 + seq * 6), endDate: day(63 + seq * 6) }; };
const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

function request(email, extra = {}) {
  const r = res();
  bookingCtl.create({
    body: {
      propertyId: pid, ...(extra.stay || nextStay()), adults: 2, children: 1,
      guest: { firstName: 'Marie', lastName: 'Durand', email, phone: '+33612345678' }, ...extra.body,
    },
    headers: {}, query: {}, visitor: { ip: '81.250.12.4' },
  }, r);
  return r;
}
const entry = (id) => db.prepare('SELECT * FROM site_quote_mails WHERE reservationId = ?').get(id) || null;
const devisRow = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

// A site devis with a stored acompte, as a request leaves it.
function siteDevis(label, { deposit = 100, lang = 'fr', clientLang = lang } = {}) {
  const r = request(`${label}@example.fr`);
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  const id = r.body.data.requestId;
  db.prepare("UPDATE reservations SET depositAmount = ?, pdfLanguage = ?, validUntil = ? WHERE id = ?").run(deposit, lang, day(20), id);
  db.prepare('UPDATE clients SET emailLanguage = ? WHERE id = (SELECT clientId FROM reservations WHERE id = ?)').run(clientLang, id);
  return id;
}

// The core sender with its SMTP replaced by a recorder.
function senderDeps({ failWith = null, smtp = true } = {}) {
  const sent = [];
  const deps = {
    ...siteQuote.defaultDeps(),
    settingsModel: Object.assign(Object.create(settingsModel), { smtpConfigured: () => smtp, decryptedSmtpSettings: () => ({}) }),
    emailServiceFactory: () => ({ async send(message) { if (failWith) throw new Error(failWith); sent.push(message); } }),
  };
  return { deps, sent };
}

function fakeProvider() {
  const calls = [];
  return {
    calls, id: 'qonto', label: 'Qonto', errorCode: 'QONTO_API_ERROR', isReady: () => true,
    async createLink(args) { calls.push(args.amountCents); return { id: `L${calls.length}`, url: `https://pay.example.test/${calls.length}`, status: 'open' }; },
    async getPayment() { return { paid: false }; },
    async getLinkStatus() { return 'open'; },
    async cancelLink() {},
    async deactivateLink() {},
  };
}
async function withProvider(provider, work) {
  const original = paymentProviders.declared;
  paymentProviders.declared = () => provider;
  try { return await work(); } finally { paymentProviders.declared = original; }
}
const setMode = (mode) => db.prepare("UPDATE email_templates SET sendMode = ?, enabled = 1 WHERE stableKey = 'site_quote'").run(mode);
const setEnabled = (on) => db.prepare("UPDATE email_templates SET enabled = ? WHERE stableKey = 'site_quote'").run(on ? 1 : 0);
const flush = (deps, now) => quoteMail.flushDue({ deps, now });
// Each test flushes only its own devis: the others' windows are cleared first.
const resetPending = () => db.prepare('DELETE FROM site_quote_mails').run();
const afterWindow = () => Date.now() + 16 * MINUTE;
const logRows = (id) => db.prepare("SELECT l.status, l.renderedSubject, l.renderedBody FROM email_log l JOIN email_templates t ON t.id = l.templateId WHERE t.stableKey = 'site_quote' AND l.reservationId = ?").all(id);

test('rule 2: a request arms the mail for the end of its 15-minute window', () => {
  const before = Date.now();
  const id = request('window@example.fr').body.data.requestId;
  const due = Date.parse(entry(id).dueAt);
  assert.ok(due >= before + 15 * MINUTE && due <= Date.now() + 15 * MINUTE, 'dueAt = now + 15 minutes');
  quoteMail.arm(id, { now: 1_800_000_000_000 });
  assert.equal(entry(id).dueAt, new Date(due).toISOString(), 'a row already there is never armed again (rule 23)');
  assert.ok(Number.isFinite(due));
});

test('rule 3: a request updated in place before the mail left starts the window again; one row, one mail', () => {
  const stay = nextStay();
  const first = request('update@example.fr', { stay });
  const { requestId: id, publicToken } = first.body.data;
  db.prepare('UPDATE site_quote_mails SET dueAt = ? WHERE reservationId = ?').run(new Date(Date.now() - 10 * MINUTE).toISOString(), id);
  const armed = entry(id).dueAt;
  const again = request('update@example.fr', { stay, body: { adults: 3, publicToken } });
  assert.equal(again.body.data.updated, true);
  assert.ok(entry(id).dueAt > armed, 'the window starts again');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM site_quote_mails WHERE reservationId = ?').get(id).n, 1);
});

test('rule 23 (was rule 4): a change after the mail left sends nothing more — one mail per devis', async () => {
  resetPending();
  setMode('auto');
  const stay = nextStay();
  const first = request('later@example.fr', { stay });
  const { requestId: id, publicToken } = first.body.data;
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(day(20), id);
  const { deps, sent } = senderDeps();
  await withProvider(null, () => flush(deps, afterWindow()));
  const toVisitor = () => sent.filter((m) => m.to === 'later@example.fr');
  assert.equal(toVisitor().length, 1);
  assert.match(toVisitor()[0].subject, /^Votre devis de séjour au Gîte$/);
  assert.ok(entry(id).sentAt);

  const changed = request('later@example.fr', { stay, body: { adults: 4, publicToken } });
  assert.equal(changed.body.data.updated, true, 'the visitor still holds the token of their drawer');
  assert.ok(entry(id).sentAt, 'nothing armed again');
  await withProvider(null, () => flush(deps, afterWindow() + 20 * MINUTE));
  assert.equal(toVisitor().length, 1);
  assert.equal(logRows(id).length, 1);
});

test('rule 5: no mail for a converted, deleted or expired devis, nor without an e-mail; nothing logged', async () => {
  resetPending();
  setMode('auto');
  const { deps, sent } = senderDeps();
  const deleted = siteDevis('deleted');
  const converted = siteDevis('converted');
  db.prepare("UPDATE reservations SET devisStatus = 'converted', convertedReservationId = 99999 WHERE id = ?").run(converted);
  const expired = siteDevis('expired');
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(day(-1), expired);
  const noEmail = siteDevis('noemail');
  db.prepare("UPDATE clients SET email = '' WHERE id = (SELECT clientId FROM reservations WHERE id = ?)").run(noEmail);
  db.pragma('foreign_keys = ON');
  db.prepare('DELETE FROM reservations WHERE id = ?').run(deleted);
  assert.equal(entry(deleted), null, 'the pending entry goes with its devis');

  const result = await flush(deps, afterWindow());
  assert.equal(sent.length, 0);
  assert.equal(result.sent, 0);
  [converted, expired, noEmail].forEach((id) => {
    assert.equal(entry(id), null, 'dropped');
    assert.equal(logRows(id).length, 0, 'nothing logged as sent');
  });
});

test('rules 8, 11, 12, 6, 18: auto sends one PDF named after the devis, in the devis language; the devis stays draft; an e-mail log row', async () => {
  resetPending();
  setMode('auto');
  const fr = siteDevis('auto-fr');
  const en = siteDevis('auto-en', { lang: 'en' });
  const { deps, sent } = senderDeps();
  await withProvider(null, () => flush(deps, afterWindow()));
  assert.equal(sent.length >= 2, true);
  const byTo = (email) => sent.find((m) => m.to === email);
  const mailFr = byTo('auto-fr@example.fr');
  const mailEn = byTo('auto-en@example.fr');
  const pdfs = (m) => m.attachments.filter((a) => a.contentType === 'application/pdf');
  assert.equal(pdfs(mailFr).length, 1);
  assert.equal(pdfs(mailFr)[0].filename, `Devis-${devisRow(fr).devisNumber}.pdf`);
  assert.equal(pdfs(mailEn)[0].filename, `Quote-${devisRow(en).devisNumber}.pdf`);
  assert.equal(pdfs(mailFr)[0].content.subarray(0, 4).toString(), '%PDF');
  assert.match(mailEn.subject, /^Your quote for your stay at/);
  assert.match(mailEn.text, /^Hello Marie,/);
  assert.equal(devisRow(fr).devisStatus || 'draft', 'draft');
  assert.deepEqual(logRows(fr).map((r) => r.status), ['sent']);
});

test('rule 8: manual queues the quote without sending or minting; disabled does neither', async () => {
  resetPending();
  const { deps, sent } = senderDeps();
  const provider = fakeProvider();
  setMode('manual');
  const queued = siteDevis('manual');
  await withProvider(provider, () => flush(deps, afterWindow()));
  const templateId = emailTemplatesModel.findByStableKey('site_quote').id;
  assert.equal(emailManualQueueModel.has(templateId, queued), true);
  assert.equal(sent.length, 0);
  assert.equal(provider.calls.length, 0, 'rule 14f — no link minted at queue time');
  assert.ok(entry(queued).sentAt, 'handled');

  setMode('auto');
  setEnabled(false);
  const off = siteDevis('disabled');
  await withProvider(provider, () => flush(deps, afterWindow()));
  assert.equal(sent.length, 0);
  assert.equal(emailManualQueueModel.has(templateId, off), false);
  assert.equal(entry(off), null);
  setEnabled(true);
});

test('rule 8, 14f: the operator sends the queued quote — PDF attached, link minted at the click', async () => {
  resetPending();
  setMode('manual');
  const id = siteDevis('click');
  const { deps } = senderDeps();
  await withProvider(null, () => flush(deps, afterWindow()));
  const templateId = emailTemplatesModel.findByStableKey('site_quote').id;
  const sentMails = [];
  const controller = buildController({
    database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, settingsModel: deps.settingsModel,
    emailServiceFactory: () => ({ async send(m) { sentMails.push(m); } }),
    manualQueueModel: emailManualQueueModel, paymentLinksModel,
  });
  const provider = fakeProvider();
  const out = res();
  await withProvider(provider, () => controller.send({ body: { reservationId: id, templateId }, query: {} }, out));
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.equal(provider.calls.length, 1, 'the link is minted by the send');
  assert.equal(sentMails[0].attachments.filter((a) => a.contentType === 'application/pdf').length, 1);
  assert.match(sentMails[0].text, /https:\/\/pay\.example\.test\/1/);
  assert.equal(emailManualQueueModel.has(templateId, id), false, 'the row leaves the queue');
  const preview = res();
  controller.preview({ query: { reservationId: String(id), templateId: String(templateId) } }, preview);
});

test('rules 19-20, 23: a failing send is logged failed and given up at once, never retried', async () => {
  resetPending();
  setMode('auto');
  const id = siteDevis('failing');
  const { deps, sent } = senderDeps({ failWith: 'smtp down' });
  const base = afterWindow();
  await withProvider(null, () => flush(deps, base));
  assert.equal(entry(id), null, 'given up on the first failure');
  assert.deepEqual(logRows(id).map((r) => r.status), ['failed']);
  await withProvider(null, () => flush(deps, base + 21 * MINUTE));
  assert.equal(logRows(id).length, 1, 'no second attempt');
  assert.equal(sent.length, 0);

  const noSmtp = siteDevis('nosmtp');
  const waiting = senderDeps({ smtp: false });
  await flush(waiting.deps, base);
  assert.equal(entry(noSmtp), null, 'not configured: logged, not retried, not queued');
  assert.deepEqual(logRows(noSmtp).map((r) => r.status), ['failed']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM email_manual_queue WHERE reservationId = ?').get(noSmtp).n, 0);
});

test('rules 19, 22: arming never throws and the request answers as it always did', () => {
  assert.doesNotThrow(() => quoteMail.arm(1, { db: { exec() {}, prepare() { throw new Error('locked'); } } }));
  const r = request('receipt@example.fr');
  assert.equal(r.statusCode, 201);
  assert.deepEqual(Object.keys(r.body.data).sort(), ['currency', 'finalPrice', 'endDate', 'propertyId', 'publicToken', 'reference', 'requestId', 'requestedOn', 'startDate', 'status', 'updated'].sort());
});

test('rules 14, 14b: an acompte devis gets a deposit link at the acompte; an open link with 24 h left is reused, a younger one retired', async () => {
  resetPending();
  setMode('auto');
  const id = siteDevis('deposit', { deposit: 123 });
  const provider = fakeProvider();
  const { deps, sent } = senderDeps();
  await withProvider(provider, () => flush(deps, afterWindow()));
  assert.deepEqual(provider.calls, [12300]);
  const link = paymentLinksModel.findOpenForStay(id, 'deposit');
  assert.equal(link.amountCents, 12300);
  const mail = sent.find((m) => m.to === 'deposit@example.fr');
  assert.match(mail.text, /Pour confirmer, réglez l'acompte en ligne \(123 €\) : https:\/\/pay\.example\.test\/1/);
  assert.match(mail.text, /Ce lien est valable jusqu'au .+\. Passé ce délai, répondez simplement à ce mail/);
  assert.match(mail.text, /Tant que l'acompte n'est pas réglé, vos dates ne sont pas bloquées/);

  const reused = await withProvider(provider, () => siteQuote.resolveLink(id));
  assert.equal(reused.url, link.url);
  assert.equal(provider.calls.length, 1, 'reused: nothing minted');

  db.prepare('UPDATE payment_links SET expiresAt = ? WHERE id = ?').run(new Date(Date.now() + 20 * HOUR).toISOString(), link.id);
  const fresh = await withProvider(provider, () => siteQuote.resolveLink(id));
  assert.notEqual(fresh.url, link.url);
  assert.equal(provider.calls.length, 2, 'under 24 h left: retired and minted again');
  assert.equal(paymentLinksModel.findById(link.id).status !== 'open', true);
});

test('rule 14: acompte off → a full link and the single-payment sentences', async () => {
  resetPending();
  setMode('auto');
  const id = siteDevis('single', { deposit: 0 });
  const provider = fakeProvider();
  const { deps, sent } = senderDeps();
  await withProvider(provider, () => flush(deps, afterWindow()));
  const link = paymentLinksModel.findOpenForStay(id, 'full');
  assert.ok(link, 'a full link');
  assert.equal(link.amountCents, Math.round(provider.calls[0]));
  const mail = sent.find((m) => m.to === 'single@example.fr');
  assert.match(mail.text, /Pour confirmer, réglez votre séjour en ligne \(\d+(,\d+)? €\) : https:\/\/pay\.example\.test\/1/);
  assert.match(mail.text, /Tant que le séjour n'est pas réglé, vos dates ne sont pas bloquées/);
  assert.doesNotMatch(mail.text, /trois fois/);

  db.prepare('UPDATE properties SET depositEnabled = 0 WHERE id = ?').run(pid);
  const off = siteDevis('switch-off', { deposit: 100 });
  await withProvider(provider, () => flush(deps, afterWindow()));
  assert.ok(paymentLinksModel.findOpenForStay(off, 'full'), 'the property switch gives the single payment too');
  db.prepare('UPDATE properties SET depositEnabled = 1 WHERE id = ?').run(pid);
});

test('rule 14c: no provider → the fallback sentence, the mail still leaves', async () => {
  resetPending();
  setMode('auto');
  siteDevis('nolink');
  const { deps, sent } = senderDeps();
  await withProvider(null, () => flush(deps, afterWindow()));
  const mail = sent.find((m) => m.to === 'nolink@example.fr');
  assert.match(mail.text, /Pour confirmer, répondez simplement à ce mail : nous vous envoyons le lien de paiement\./);
  assert.doesNotMatch(mail.text, /https:\/\//);
  assert.doesNotMatch(mail.text, /Ce lien est valable/);
});

test('rule 14d: a sent quote with a minted link counts as the acompte request sent', async () => {
  resetPending();
  setMode('auto');
  const id = siteDevis('requested', { deposit: 90 });
  const { deps } = senderDeps();
  await withProvider(fakeProvider(), () => flush(deps, afterWindow()));
  db.prepare("UPDATE reservations SET kind = 'reservation', depositPaid = 0, balanceAmount = 200, balancePaid = 0 WHERE id = ?").run(id);
  const found = require('../../../domains/reservations/models/reservationsModel').listPaymentDeadlineCandidates(todayIso()).find((r) => r.id === id);
  db.prepare("UPDATE reservations SET kind = 'devis' WHERE id = ?").run(id);
  assert.ok(found, 'the stay is a candidate');
  assert.equal(Number(found.depositRequestSent), 1);
});

test('rule 14e (quote-full-or-installments rules 5, 10, 12): the two choices are printed only when the setting is on and the arrival leaves 30 days', async () => {
  resetPending();
  setMode('auto');
  db.prepare('UPDATE app_settings SET quoteInstallmentsEnabled = 1, companyIban = ?, companyBic = ?').run('FR7612345678901234567890123', 'QNTOFRP1XXX');
  const far = siteDevis('trois-fois', { deposit: 0 });
  const near = request('trop-pres@example.fr', { stay: { startDate: day(6), endDate: day(8) } }).body.data.requestId;
  db.prepare('UPDATE reservations SET validUntil = ?, depositAmount = 0 WHERE id = ?').run(day(3), near);
  const { deps, sent } = senderDeps();
  await withProvider(null, () => flush(deps, afterWindow()));
  const offered = sent.find((m) => m.to === 'trois-fois@example.fr').text;
  assert.match(offered, /Deux façons de régler/);
  assert.match(offered, /Option 2 — En 3 fois :\n- Acompte : /);
  assert.match(offered, /libellé : \d{4}-\d{2}-\d{3} ACOMPTE/);
  assert.match(offered, /IBAN : FR7612345678901234567890123/);
  assert.doesNotMatch(offered, /Contactez-nous, nous mettons en place un échéancier/);
  const closeBy = sent.find((m) => m.to === 'trop-pres@example.fr').text;
  assert.doesNotMatch(closeBy, /trois fois|3 fois/);
  assert.match(closeBy, /IBAN : FR76/, 'the transfer block does not depend on the installments');
  assert.ok(far && near);
  db.prepare("UPDATE app_settings SET quoteInstallmentsEnabled = 0, companyIban = '', companyBic = ''").run();
});

test('rule 13: the body follows the spec order, in French and in English', async () => {
  resetPending();
  setMode('auto');
  siteDevis('order-fr');
  siteDevis('order-en', { lang: 'en' });
  db.prepare("UPDATE app_settings SET companyPhone = '04 95 00 00 00'").run();
  const { deps, sent } = senderDeps();
  await withProvider(fakeProvider(), () => flush(deps, afterWindow()));
  const fr = sent.find((m) => m.to === 'order-fr@example.fr').text;
  const positions = [
    'Bonjour Marie,', 'Vous trouverez votre devis (référence', 'Récapitulatif :', '- Voyageurs : 2 adultes, 1 enfant', 'Ce devis est valable jusqu\'au',
    'vos dates ne sont pas bloquées', 'Pour confirmer, réglez l\'acompte en ligne', 'Une question, une demande particulière', 'appelez-nous au 04 95 00 00 00', 'À très bientôt,',
  ].map((s) => fr.indexOf(s));
  assert.ok(positions.every((p) => p >= 0), `every part is there: ${positions}`);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'in the spec order');
  const en = sent.find((m) => m.to === 'order-en@example.fr').text;
  assert.match(en, /Guests: 2 adults, 1 child/);
  assert.match(en, /To confirm, pay the deposit online \(€\d+\): https:\/\//);
  assert.match(en, /This link is valid until/);
  db.prepare("UPDATE app_settings SET companyPhone = ''").run();
  siteDevis('nophone');
  await withProvider(null, () => flush(deps, afterWindow()));
  assert.doesNotMatch(sent.find((m) => m.to === 'nophone@example.fr').text, /appelez-nous/);
});

test('English visitor, template without an English text → no mail, logged (email-language-fr-en.md rule 9)', async () => {
  resetPending();
  setMode('auto');
  const id = siteDevis('noenglish', { lang: 'en' });
  db.prepare("UPDATE email_templates SET bodyEn = '' WHERE stableKey = 'site_quote'").run();
  const { deps, sent } = senderDeps();
  await withProvider(null, () => flush(deps, afterWindow()));
  assert.equal(sent.some((m) => m.to === 'noenglish@example.fr'), false);
  assert.deepEqual(logRows(id).map((r) => r.status), ['failed']);
  assert.equal(entry(id), null, 'dropped, not retried');
  db.prepare("UPDATE email_templates SET bodyEn = ? WHERE stableKey = 'site_quote'").run(DEFAULT_TEMPLATES.find((t) => t.stableKey === 'site_quote').bodyEn);
});

test('rules 7, 9, 10: seeded in French and English, auto by default, event-triggered, no cron; every name is catalogued', () => {
  const template = DEFAULT_TEMPLATES.find((t) => t.stableKey === 'site_quote');
  assert.ok(template && template.body && template.bodyEn && template.subject && template.subjectEn);
  assert.equal(template.sendMode, 'auto');
  assert.ok(EVENT_TRIGGERED_STABLE_KEYS.includes('site_quote'));
  assert.equal(PAYMENT_STABLE_KEYS.includes('site_quote'), false, 'a receipt, not a dunning mail');
  assert.equal(templateAutoSends({ ...template, enabled: 1 }), true);
  const allowed = templateAllowed();
  ['subject', 'body', 'subjectEn', 'bodyEn'].forEach((field) => assert.equal(tokenError(field, template[field], allowed), null, field));
  const stored = db.prepare("SELECT sendMode FROM email_templates WHERE stableKey = 'site_quote'").get();
  assert.ok(stored, 'seeded by the boot');
  setMode('manual');
  assert.equal(stableKeyAutoSends(emailTemplatesModel, 'site_quote'), false);
  setMode('auto');
});

test('rule 1: only a devis born of a website request is mailed — one typed in the app is not', () => {
  const row = { kind: 'devis', requestOrigin: null, validUntil: day(5), clientId: 1 };
  const client = { email: 'a@example.fr' };
  assert.equal(siteQuote.ineligibleReason({ row, client, todayIso: todayIso() }), 'not-public');
  assert.equal(siteQuote.ineligibleReason({ row: { ...row, requestOrigin: 'public' }, client, todayIso: todayIso() }), null);
});

test('rules 15, 16: every address is written in full, and the mail is the branded one (HTML beside the text)', async () => {
  resetPending();
  setMode('auto');
  siteDevis('branded');
  const { deps, sent } = senderDeps();
  await withProvider(fakeProvider(), () => flush(deps, afterWindow()));
  const mail = sent.find((m) => m.to === 'branded@example.fr');
  assert.ok(mail.text.length > 0 && /<html|<body|<table/i.test(mail.html));
  const urls = mail.text.match(/\bhttps?:\/\/\S+/g) || [];
  assert.ok(urls.length > 0 && urls.every((u) => u.startsWith('https://')));
});

test('rule 14d (review): a link the mail minted does not make the request « touched » — still purged, and a later request updates in place', async () => {
  resetPending();
  setMode('auto');
  const stay = nextStay();
  const first = request('untouched@example.fr', { stay });
  const id = first.body.data.requestId;
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(day(20), id);
  const { deps, sent } = senderDeps();
  const provider = fakeProvider();
  await withProvider(provider, () => flush(deps, afterWindow()));
  assert.equal(provider.calls.length, 1);
  assert.equal(db.prepare('SELECT origin FROM payment_links WHERE reservationId = ?').get(id).origin, 'site-quote-mail');

  const again = request('untouched@example.fr', { stay, body: { adults: 4 } });
  assert.equal(again.body.data.updated, true, 'no token, yet the quote is changed in place');
  assert.equal(db.prepare('SELECT adults FROM reservations WHERE id = ?').get(id).adults, 4);
  await withProvider(provider, () => flush(deps, afterWindow() + 20 * MINUTE));
  assert.equal(sent.filter((m) => m.to === 'untouched@example.fr').length, 1, 'one mail per devis (rule 23)');

  const devisModel = require('../../../domains/devis/models/devisModel');
  assert.equal(devisModel.purgePublicRequest(id).deleted, false, 'its link is still open (R3-4)');
  db.prepare("UPDATE payment_links SET status = 'expired', expiresAt = '2020-01-01T00:00:00.000Z', lastPolledAt = '2020-01-02T00:00:00.000Z' WHERE reservationId = ?").run(id);
  assert.equal(devisModel.purgePublicRequest(id).deleted, true, 'once the link is dead and read after its end, the purge takes it');

  const opened = siteDevis('opened');
  await withProvider(provider, () => siteQuote.resolveLink(opened));
  db.prepare("UPDATE payment_links SET origin = NULL WHERE reservationId = ?").run(opened);
  assert.equal(devisModel.purgePublicRequest(opened).deleted, false, 'a link the visitor opened on the site is a sign of life');
});

test('rule 14d (review): the request counts as sent once the devis became a reservation', async () => {
  resetPending();
  setMode('auto');
  const id = siteDevis('converted-14d', { deposit: 90 });
  const { deps } = senderDeps();
  await withProvider(fakeProvider(), () => flush(deps, afterWindow()));
  const devisModel = require('../../../domains/devis/models/devisModel');
  const converted = devisModel.convertToReservation(id);
  assert.ok(converted.ok || converted.data, JSON.stringify(converted));
  const reservationId = devisRow(id).convertedReservationId;
  assert.ok(reservationId);
  db.prepare('UPDATE reservations SET depositAmount = 90, depositPaid = 0, balanceAmount = 200, balancePaid = 0 WHERE id = ?').run(reservationId);
  const found = require('../../../domains/reservations/models/reservationsModel').listPaymentDeadlineCandidates(todayIso()).find((r) => r.id === reservationId);
  assert.ok(found, 'the stay is a candidate');
  assert.equal(Number(found.depositRequestSent), 1);
});

test('rule 14c (review): manual send, link refused at the click — the unedited preview is written again with the fallback, an edited text is refused', async () => {
  resetPending();
  setMode('manual');
  const id = siteDevis('nolinkclick');
  const templateId = emailTemplatesModel.findByStableKey('site_quote').id;
  const failing = { ...fakeProvider(), async createLink() { throw new Error('down'); } };
  const sentMails = [];
  const { deps } = senderDeps();
  const controller = buildController({
    database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, settingsModel: deps.settingsModel,
    emailServiceFactory: () => ({ async send(m) { sentMails.push(m); } }),
    manualQueueModel: emailManualQueueModel, paymentLinksModel,
  });
  const preview = res();
  await withProvider(failing, async () => controller.preview({ query: { reservationId: String(id), templateId: String(templateId) } }, preview));
  assert.match(preview.body.body, /créé à l'envoi/, 'the preview shows the placeholder');
  assert.deepEqual(preview.body.attachments, [`Devis-${devisRow(id).devisNumber}.pdf`]);

  const edited = res();
  await withProvider(failing, () => controller.send({ body: { reservationId: id, templateId, overrides: { subject: preview.body.subject, body: `${preview.body.body}\nMerci !` } }, query: {} }, edited));
  assert.equal(edited.statusCode, 409);
  assert.equal(edited.body.error, 'PAYMENT_LINK_UNAVAILABLE');
  assert.equal(sentMails.length, 0);

  const plain = res();
  await withProvider(failing, () => controller.send({ body: { reservationId: id, templateId, overrides: { subject: preview.body.subject, body: preview.body.body } }, query: {} }, plain));
  assert.equal(plain.body.ok, true, JSON.stringify(plain.body));
  assert.match(sentMails[0].text, /Pour confirmer, répondez simplement à ce mail/);
  assert.doesNotMatch(sentMails[0].text, /créé à l'envoi/);
});

test('rule 14f (review): a link the operator took out of the text is neither minted nor recorded', async () => {
  resetPending();
  setMode('manual');
  const id = siteDevis('linkremoved');
  const templateId = emailTemplatesModel.findByStableKey('site_quote').id;
  const provider = fakeProvider();
  const sentMails = [];
  const { deps } = senderDeps();
  const controller = buildController({
    database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, settingsModel: deps.settingsModel,
    emailServiceFactory: () => ({ async send(m) { sentMails.push(m); } }),
    manualQueueModel: emailManualQueueModel, paymentLinksModel,
  });
  const out = res();
  await withProvider(provider, () => controller.send({ body: { reservationId: id, templateId, overrides: { subject: 'Votre devis', body: 'Bonjour, voici votre devis. À bientôt.' } }, query: {} }, out));
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.equal(provider.calls.length, 0, 'nothing minted');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payment_links WHERE reservationId = ?').get(id).n, 0);
});

test('rule 9 (review): a template without its English text drops the mail before any link is minted', async () => {
  resetPending();
  setMode('auto');
  siteDevis('noenglish2', { lang: 'en' });
  db.prepare("UPDATE email_templates SET bodyEn = '' WHERE stableKey = 'site_quote'").run();
  const provider = fakeProvider();
  const { deps, sent } = senderDeps();
  await withProvider(provider, () => flush(deps, afterWindow()));
  assert.equal(provider.calls.length, 0);
  assert.equal(sent.length, 0);
  db.prepare("UPDATE email_templates SET bodyEn = ? WHERE stableKey = 'site_quote'").run(DEFAULT_TEMPLATES.find((t) => t.stableKey === 'site_quote').bodyEn);
});

test('rule 5 (review): dates that can no longer be booked → no mail, no link; a queued row is pruned', async () => {
  resetPending();
  setMode('auto');
  const stay = nextStay();
  const id = request('taken@example.fr', { stay }).body.data.requestId;
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(day(20), id);
  db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Autre', 'Client', 'autre-taken@example.fr')").run();
  const other = db.prepare("SELECT id FROM clients WHERE email = 'autre-taken@example.fr'").get().id;
  const book = () => db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, platform) VALUES ('reservation', ?, ?, ?, ?, 2, 300, 'direct')")
    .run(pid, other, stay.startDate, stay.endDate).lastInsertRowid;
  const booked = Number(book());
  const provider = fakeProvider();
  const { deps, sent } = senderDeps();
  await withProvider(provider, () => flush(deps, afterWindow()));
  assert.equal(sent.some((m) => m.to === 'taken@example.fr'), false);
  assert.equal(provider.calls.length, 0);
  assert.equal(entry(id), null);

  db.prepare('DELETE FROM reservations WHERE id = ?').run(booked);
  setMode('manual');
  quoteMail.arm(id, { now: Date.now() - 20 * MINUTE });
  await withProvider(provider, () => flush(deps, afterWindow()));
  const templateId = emailTemplatesModel.findByStableKey('site_quote').id;
  assert.equal(emailManualQueueModel.has(templateId, id), true, 'queued while the dates are free');
  book();
  await withProvider(provider, () => flush(deps, afterWindow()));
  assert.equal(emailManualQueueModel.has(templateId, id), false, 'pruned once they are taken');
});

test('rule 14c (review): a quote the prepaid money covers promises no link and asks for no reply', async () => {
  resetPending();
  setMode('auto');
  siteDevis('covered');
  const prepaid = require('../../../domains/finance/utils/prepaidSources');
  const held = prepaid.heldCentsFor;
  const reduction = prepaid.reductionCents;
  prepaid.heldCentsFor = () => 1_000_000;
  prepaid.reductionCents = (_id, asked) => asked;
  const provider = fakeProvider();
  const { deps, sent } = senderDeps();
  try { await withProvider(provider, () => flush(deps, afterWindow())); } finally { prepaid.heldCentsFor = held; prepaid.reductionCents = reduction; }
  const text = sent.find((m) => m.to === 'covered@example.fr').text;
  assert.equal(provider.calls.length, 0);
  assert.doesNotMatch(text, /Pour confirmer/);
  assert.doesNotMatch(text, /https:\/\//);
  assert.match(text, /Une question, une demande particulière/);
});

test('rule 5 (review): a devis the operator already sent or accepted gets no mail', async () => {
  resetPending();
  setMode('auto');
  const sentStatus = siteDevis('opsent');
  const accepted = siteDevis('opaccepted');
  db.prepare("UPDATE reservations SET devisStatus = 'sent' WHERE id = ?").run(sentStatus);
  db.prepare("UPDATE reservations SET devisStatus = 'accepted' WHERE id = ?").run(accepted);
  const { deps, sent } = senderDeps();
  await withProvider(fakeProvider(), () => flush(deps, afterWindow()));
  assert.equal(sent.length, 0);
  assert.equal(entry(sentStatus), null);
  assert.equal(entry(accepted), null);
});
