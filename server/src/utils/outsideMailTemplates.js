/**
 * The e-mails a customer gets from no stay (specs/emails/outside-stay-email-log.md rules 16-20): stored templates like every other e-mail, rendered by the core
 * from the facts a plugin (or the core) hands it. The plugin computes — one variable per fact, ready to print — and never writes a sentence.
 *
 *   OUTSIDE_STAY_TEMPLATE_KEYS                          the six templates of the section « Bain et bons cadeaux »
 *   AUTOMATIC_KEYS                                      the three that answer the customer's own action and leave by themselves (rule 22)
 *   renderOutsideMail(template, { lang, vars, flags, onEnglishMissing, settings }) → { subject, text, lang, englishMissing }
 *       `vars` / `flags`: plain objects, or a function `(usedLang) => ({ vars, flags })` called once the side is chosen (rule 19: a French fallback gets French facts)
 *       `onEnglishMissing`: 'french' (an automatic answer leaves in French rather than not at all) | 'refuse' (the click of an operator: the caller refuses)
 */

const { renderTemplate } = require('./emailTemplateRenderer');
const { normaliseLang, pickTemplateSide, englishMissing } = require('./emailTemplateLanguage');
const { resolveEmailIdentity } = require('./emailIdentity');

const SESSION_BOOKING = 'session_booking_confirmation';
const VOUCHER_USE = 'voucher_use_confirmation';
const VOUCHER_RECEIPT = 'voucher_receipt';
const VOUCHER_LINK = 'voucher_payment_link';
const VISIT_LINK = 'visit_payment_request';
const OUTSIDE_INVOICE = 'outside_invoice';

const OUTSIDE_STAY_TEMPLATE_KEYS = Object.freeze([SESSION_BOOKING, VOUCHER_USE, VOUCHER_RECEIPT, VOUCHER_LINK, VISIT_LINK, OUTSIDE_INVOICE]);
const AUTOMATIC_KEYS = Object.freeze([SESSION_BOOKING, VOUCHER_USE, VOUCHER_RECEIPT]);

/** What every outside e-mail may read from the house, under what the caller states. */
function houseVars(settings = {}) {
  const phone = String(settings.companyPhone || '');
  return {
    vars: { companyPhone: phone, senderName: resolveEmailIdentity(settings).fromName },
    flags: { hasCompanyPhone: phone.trim().length > 0 },
  };
}

function renderOutsideMail(template, {
  lang = 'fr', vars = {}, flags = {}, onEnglishMissing = 'french', settings = {},
} = {}) {
  const wanted = normaliseLang(lang);
  const missing = englishMissing(template, wanted);
  const used = missing && onEnglishMissing === 'french' ? 'fr' : wanted;
  const side = pickTemplateSide(template, used);
  const house = houseVars(settings);
  // Rule 19 — the facts are built for the side the core really uses: a function is called with `used`, after the fallback to French was decided.
  const computed = [vars, flags].filter((part) => typeof part === 'function').map((part) => part(used) || {});
  const ownVars = { ...(typeof vars === 'function' ? {} : vars), ...Object.assign({}, ...computed.map((part) => part.vars)) };
  const ownFlags = { ...(typeof flags === 'function' ? {} : flags), ...Object.assign({}, ...computed.map((part) => part.flags)) };
  const rendered = renderTemplate(side, { vars: { ...house.vars, ...ownVars }, flags: { ...house.flags, ...ownFlags } });
  return {
    subject: rendered.subject.replace(/[\r\n]+/g, ' '), text: rendered.body, lang: used, englishMissing: missing,
  };
}

module.exports = {
  OUTSIDE_STAY_TEMPLATE_KEYS, AUTOMATIC_KEYS, SESSION_BOOKING, VOUCHER_USE, VOUCHER_RECEIPT, VOUCHER_LINK, VISIT_LINK, OUTSIDE_INVOICE, renderOutsideMail, houseVars,
};
