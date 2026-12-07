/**
 * The e-mail of an invoice (specs/accounting/online-sale-invoices.md rules 26-28): the manual template `outside_invoice`, rendered from the facts a plugin hands it, with Qonto's PDF
 * attached by the plugin that sends it. The plugin states the facts; the core owns the words. Nothing here sends, and nothing leaves without the operator's click.
 *
 *   isValidEmail(value)                                  → boolean
 *   attachmentName(number)                               → « F-2026-0231.pdf »
 *   factsOf({ firstName, number, saleLabel, amountCents }) → `(usedLang) => { vars, flags }` — for `ctx.mail.sendTemplate`; `saleLabel` is a string or `(lang) => string`
 *   preview({ to, lang, firstName, number, saleLabel, amountCents }) → { to, lang, subject, text, attachmentName }, or throws `ENGLISH_VERSION_MISSING` (an operator's click never leaves in the wrong language)
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STABLE_KEY = 'outside_invoice';

const isValidEmail = (value) => typeof value === 'string' && EMAIL.test(value.trim());
const attachmentName = (number) => `${String(number || 'facture').replace(/[^\w.-]+/g, '-')}.pdf`;

function factsOf({
  firstName = '', number, saleLabel, amountCents,
}) {
  const { emailAmount } = require('./emailMoney');
  return (lang) => ({
    vars: {
      clientFirstName: String(firstName || '').trim(),
      invoiceNumber: String(number || ''),
      saleLabel: typeof saleLabel === 'function' ? saleLabel(lang) : String(saleLabel || ''),
      invoiceAmount: emailAmount(Number(amountCents) / 100, lang),
    },
    flags: {},
  });
}

function preview({
  to = '', lang = 'fr', firstName, number, saleLabel, amountCents,
}) {
  const template = require('../models/emailTemplatesModel').findByStableKey(STABLE_KEY);
  if (!template) throw Object.assign(new Error('NO_TEMPLATE'), { code: 'NO_TEMPLATE' });
  const rendered = require('./outsideMailTemplates').renderOutsideMail(template, {
    lang, vars: factsOf({ firstName, number, saleLabel, amountCents }), onEnglishMissing: 'refuse', settings: require('../models/settingsModel').read(),
  });
  if (rendered.englishMissing) throw Object.assign(new Error('ENGLISH_VERSION_MISSING'), { code: 'ENGLISH_VERSION_MISSING' });
  return {
    to, lang: rendered.lang, subject: rendered.subject, text: rendered.text, attachmentName: attachmentName(number),
  };
}

module.exports = {
  STABLE_KEY, isValidEmail, attachmentName, factsOf, preview,
};
