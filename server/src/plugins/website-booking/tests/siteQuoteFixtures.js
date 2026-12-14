// Shared fixtures of the site-quote-email.*.unit.test.js suites (specs/emails/site-quote-email.md): a property with a price, a
// website request, the core sender with its SMTP replaced by a recorder, a fake payment provider, and the manual-send controller.
require('./isolatedDb');
const assert = require('node:assert/strict');

process.env.TZ = 'Europe/Paris';
const db = require('../../../database');
require('../settings').termsSettings = () => ({ requireTermsAcceptance: false });
require('../../../domains/emails/utils/notificationService').notifyNewSiteDevis = async () => {};
const bookingCtl = require('../controllers/publicBookingRequestController');
const quoteMail = require('../quoteMail');
db.exec(quoteMail.TABLE_SQL);
const siteQuote = require('../../../domains/emails/utils/siteQuoteMail');
const paymentProviders = require('../../../domains/payments/utils/paymentProviders');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const emailTemplatesModel = require('../../../domains/emails/models/emailTemplatesModel');
const emailLogModel = require('../../../domains/emails/models/emailLogModel');
const emailManualQueueModel = require('../../../domains/emails/models/emailManualQueueModel');
const settingsModel = require('../../../domains/settings/models/settingsModel');
const { buildController } = require('../../../domains/emails/controllers/emailsController');
const { todayIso } = require('../../../shared/localDate');

const MINUTE = 60 * 1000;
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

function siteDevis(label, { deposit = 100, lang = 'fr', clientLang = lang, stay } = {}) {
  const r = request(`${label}@example.fr`, stay ? { stay } : {});
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  const id = r.body.data.requestId;
  db.prepare('UPDATE reservations SET depositAmount = ?, pdfLanguage = ?, validUntil = ? WHERE id = ?').run(deposit, lang, day(20), id);
  db.prepare('UPDATE clients SET emailLanguage = ? WHERE id = (SELECT clientId FROM reservations WHERE id = ?)').run(clientLang, id);
  return { id, token: r.body.data.publicToken };
}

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
  const cancelled = [];
  return {
    calls, cancelled, id: 'qonto', label: 'Qonto', errorCode: 'QONTO_API_ERROR', isReady: () => true,
    async createLink(args) { calls.push(args.amountCents); return { id: `L${calls.length}`, url: `https://pay.example.test/${calls.length}`, status: 'open' }; },
    async getPayment() { return { paid: false }; },
    async getLinkStatus() { return 'open'; },
    async cancelLink(id) { cancelled.push(id); },
    async deactivateLink(id) { cancelled.push(id); },
  };
}
async function withProvider(provider, work) {
  const original = paymentProviders.declared;
  paymentProviders.declared = () => provider;
  try { return await work(); } finally { paymentProviders.declared = original; }
}
const setMode = (mode) => db.prepare("UPDATE email_templates SET sendMode = ?, enabled = 1 WHERE stableKey = 'site_quote'").run(mode);
const flush = (deps, now) => quoteMail.flushDue({ deps, now });
const resetPending = () => db.prepare('DELETE FROM site_quote_mails').run();
const afterWindow = () => Date.now() + 16 * MINUTE;
const logRows = (id) => db.prepare("SELECT l.status, l.errorMessage, l.renderedSubject FROM email_log l JOIN email_templates t ON t.id = l.templateId WHERE t.stableKey = 'site_quote' AND l.reservationId = ?").all(id);
const templateId = () => emailTemplatesModel.findByStableKey('site_quote').id;

function manualController(deps) {
  const mails = [];
  const controller = buildController({
    database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, settingsModel: deps.settingsModel,
    emailServiceFactory: () => ({ async send(m) { mails.push(m); } }),
    manualQueueModel: emailManualQueueModel, paymentLinksModel,
  });
  return { controller, mails };
}

module.exports = {
  db, bookingCtl, quoteMail, siteQuote, paymentLinksModel, emailTemplatesModel, emailManualQueueModel, MINUTE, day, pid, res, request, entry,
  devisRow, siteDevis, senderDeps, fakeProvider, withProvider, setMode, flush, resetPending, afterWindow, logRows, templateId, manualController,
};
