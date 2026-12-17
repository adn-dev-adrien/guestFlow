// specs/accounting/online-sale-invoices.md rules 26-28 — the invoice by e-mail: the manual template `outside_invoice`, sent by GuestFlow with Qonto's PDF attached as <number>.pdf, never
// automatic; the address judged on the field, the English side refused when missing; the mail written to the history and sent again with the PDF read again.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const invoiceMail = require('../domains/emails/utils/invoiceMail');
const { AUTOMATIC_KEYS, OUTSIDE_STAY_TEMPLATE_KEYS } = require('../domains/emails/utils/outsideMailTemplates');
const { DEFAULT_TEMPLATES, EVENT_TRIGGERED_STABLE_KEYS, pluginsOfTemplate } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const mailLog = require('../domains/emails/utils/outsideStayMailLog');
const { renderLikeCore } = require('./outsideMailFixtures');

registry.configure({ isActive: () => true, allows: () => true });

const sent = [];
const pdfs = { calls: 0, answer: { bytes: Buffer.from('%PDF-1.4 test') } };
const facts = {
  cancelled: false,
  number: 'F-2026-0231',
  amountCents: 6400,
  firstName: 'Camille',
  to: 'camille.durand@example.test',
  lang: 'fr',
  saleLabel: (lang) => (lang === 'en' ? 'Nordic bath session on 12/12' : 'Séance de bain nordique du 12/12'),
  clientLabel: 'Camille Durand',
  placeLabel: 'Passage du 12/12',
  ficheUrl: '/passages/9',
  saleId: 3,
};
const mailer = invoiceMail.createMailer({
  kind: 'bath-invoice',
  label: 'Facture',
  sendTemplate: async (mail) => { sent.push(renderLikeCore(mail)); return { sent: true }; },
  find: (id) => (String(id) === '9' ? facts : null),
  pdf: async () => { pdfs.calls += 1; return pdfs.answer; },
});
test.beforeEach(() => { sent.length = 0; pdfs.calls = 0; pdfs.answer = { bytes: Buffer.from('%PDF-1.4 test') }; facts.cancelled = false; });

test('rule 26 — the template ships « auto » (sale-invoice-billing-address rule 13): event-triggered, in the section « Bain et bons cadeaux », and in none of the locked automatic ones', () => {
  const template = DEFAULT_TEMPLATES.find((t) => t.stableKey === 'outside_invoice');
  assert.deepEqual([template.sendMode, template.anchor, Boolean(template.bodyEn && template.subjectEn)], ['auto', 'outsideStay', true]);
  assert.ok(OUTSIDE_STAY_TEMPLATE_KEYS.includes('outside_invoice'));
  assert.equal(AUTOMATIC_KEYS.includes('outside_invoice'), false, 'the operator can still set it « Manuel »');
  assert.ok(EVENT_TRIGGERED_STABLE_KEYS.includes('outside_invoice'), 'never in the date-driven queue');
  assert.deepEqual(pluginsOfTemplate('outside_invoice'), ['hourly-resources', 'gift-vouchers']);
});

test('rule 26 — both plugins may send it, no other plugin', async () => {
  const send = (id) => createContext(id, { db: {}, mailService: () => ({ send: async () => ({}) }), templates: () => ({ findByStableKey: () => null }) }).mail.sendTemplate({ stableKey: 'outside_invoice', to: 'a@b.test' });
  for (const id of ['hourly-resources', 'gift-vouchers']) await assert.rejects(() => send(id), /no stored template/, id);
  await assert.rejects(() => send('online-payment'), /is not a template of this plugin/);
});

test('rule 27 — the dialog\'s preview: the recipient, the language, the rendered subject and text, the attachment name', async () => {
  const fr = await mailer.preview('9', {});
  assert.equal(fr.status, 200);
  assert.deepEqual([fr.body.to, fr.body.lang, fr.body.attachmentName], ['camille.durand@example.test', 'fr', 'F-2026-0231.pdf']);
  assert.match(fr.body.subject, /F-2026-0231/);
  assert.match(fr.body.text, /Camille/);
  assert.match(fr.body.text, /Séance de bain nordique du 12\/12/);
  assert.match(fr.body.text, /64 €/);
  const en = await mailer.preview('9', { lang: 'en', to: 'someone@example.test' });
  assert.deepEqual([en.body.to, en.body.lang], ['someone@example.test', 'en']);
  assert.match(en.body.text, /Nordic bath session/);
  assert.match(en.body.text, /€64/);
});

test('rule 27 — an invalid or empty address is refused on the field, and nothing leaves', async () => {
  const bad = await mailer.send('9', { to: 'not-an-address', lang: 'fr' });
  assert.deepEqual([bad.status, bad.body.code, bad.body.error], [400, 'INVALID_EMAIL', 'Adresse invalide.']);
  const empty = await mailer.send('9', { to: '  ', lang: 'fr' });
  assert.deepEqual([empty.status, empty.body.code, empty.body.error], [400, 'INVALID_EMAIL', 'Adresse requise.']);
  assert.deepEqual([sent.length, pdfs.calls], [0, 0]);
});

test('rule 27 — an English side missing is refused, as for every click of the operator: the mail is never sent in French instead', async () => {
  const template = DEFAULT_TEMPLATES.find((t) => t.stableKey === 'outside_invoice');
  const refusing = invoiceMail.createMailer({
    kind: 'bath-invoice',
    label: 'Facture',
    sendTemplate: async (mail) => {
      const rendered = require('../domains/emails/utils/outsideMailTemplates').renderOutsideMail({ ...template, subjectEn: '', bodyEn: '' }, {
        lang: mail.lang, vars: mail.vars, onEnglishMissing: mail.onEnglishMissing,
      });
      if (rendered.englishMissing) throw Object.assign(new Error('ENGLISH_VERSION_MISSING'), { code: 'ENGLISH_VERSION_MISSING' });
      return { sent: true };
    },
    find: () => facts,
    pdf: async () => pdfs.answer,
  });
  const answer = await refusing.send('9', { to: 'a@example.test', lang: 'en' });
  assert.deepEqual([answer.status, answer.body.code], [422, 'ENGLISH_MISSING']);
});

test('rules 26, 28 — « Envoyer » sends the template with Qonto\'s PDF attached as <number>.pdf, and records the mail under its kind with the fiche line and the client', async () => {
  const done = await mailer.send('9', { to: 'camille.durand@example.test', lang: 'fr' });
  assert.deepEqual([done.status, done.body], [200, { sent: true, to: 'camille.durand@example.test' }]);
  const [mail] = sent;
  assert.equal(mail.stableKey, 'outside_invoice');
  assert.deepEqual(mail.attachments.map((a) => [a.filename, a.contentType, a.content.toString()]), [['F-2026-0231.pdf', 'application/pdf', '%PDF-1.4 test']]);
  assert.deepEqual(mail.record, {
    kind: 'bath-invoice', label: 'Facture', mailKey: 'bath-invoice:9', saleId: 3, ficheUrl: '/passages/9', clientLabel: 'Camille Durand', placeLabel: 'Passage du 12/12',
  });
});

test('rule 28 — « Renvoyer » sends the same mail again to the same address, the PDF fetched again at that moment; a cancelled invoice or a missing PDF refuses', async () => {
  await mailer.send('9', { to: 'camille.durand@example.test', lang: 'fr' });
  assert.equal(pdfs.calls, 1);
  await mailer.resend({ mailKey: 'bath-invoice:9', to: 'camille.durand@example.test' });
  assert.equal(pdfs.calls, 2, 'the PDF is read again');
  assert.equal(sent.length, 2);
  facts.cancelled = true;
  await assert.rejects(() => mailer.resend({ mailKey: 'bath-invoice:9', to: 'camille.durand@example.test' }), (error) => error.refused === true && /annulée/.test(error.message));
  facts.cancelled = false;
  pdfs.answer = { error: 'PDF pas encore prêt chez Qonto. Réessayer dans un instant.', status: 409, code: 'ISSUER_PDF_PENDING' };
  await assert.rejects(() => mailer.resend({ mailKey: 'bath-invoice:9', to: 'camille.durand@example.test' }), (error) => error.refused === true && /pas encore prêt/.test(error.message));
});

test('rule 26 — a cancelled invoice sends nothing, a PDF not rendered is a 409 « Réessayer dans un instant », a failing SMTP is a 502', async () => {
  facts.cancelled = true;
  assert.deepEqual((await mailer.send('9', { to: 'a@example.test' })).body.code, 'INVOICE_CANCELLED');
  facts.cancelled = false;
  pdfs.answer = { error: 'PDF pas encore prêt chez Qonto. Réessayer dans un instant.', status: 409, code: 'ISSUER_PDF_PENDING' };
  const pending = await mailer.send('9', { to: 'a@example.test' });
  assert.deepEqual([pending.status, pending.body.code], [409, 'ISSUER_PDF_PENDING']);
  pdfs.answer = { bytes: Buffer.from('x') };
  const failing = invoiceMail.createMailer({
    kind: 'bath-invoice', label: 'Facture', sendTemplate: async () => { throw new Error('SMTP down'); }, find: () => facts, pdf: async () => pdfs.answer,
  });
  assert.deepEqual([(await failing.send('9', { to: 'a@example.test' })).status], [502]);
  assert.equal((await mailer.send('404', { to: 'a@example.test' })).status, 404);
});

test('rule 28 — the plugin that owns the kind sends it again: the history finds its handler, and a plugin that is switched off has none', () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('hourly-resources', {}).mail.onResend('bath-invoice', async () => {});
  assert.equal(mailLog.ownerOf('bath-invoice').pluginId, 'hourly-resources');
  registry.configure({ isActive: () => false, allows: () => true });
  assert.equal(mailLog.ownerOf('bath-invoice'), null);
});
