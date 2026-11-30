/**
 * The e-mails a customer gets from no stay (specs/emails/outside-stay-email-log.md rules 16-20): stored templates like every other e-mail, rendered by the core
 * from the facts a plugin (or the core) hands it. The plugin computes — one variable per fact, ready to print — and never writes a sentence.
 *
 *   OUTSIDE_STAY_TEMPLATE_KEYS                          the five templates of the section « Bain et bons cadeaux »
 *   AUTOMATIC_KEYS                                      the three that answer the customer's own action and leave by themselves (rule 22)
 *   renderOutsideMail(template, { lang, vars, flags, onEnglishMissing, settings }) → { subject, text, lang, englishMissing }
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

const OUTSIDE_STAY_TEMPLATE_KEYS = Object.freeze([SESSION_BOOKING, VOUCHER_USE, VOUCHER_RECEIPT, VOUCHER_LINK, VISIT_LINK]);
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
  const rendered = renderTemplate(side, { vars: { ...house.vars, ...vars }, flags: { ...house.flags, ...flags } });
  return {
    subject: rendered.subject.replace(/[\r\n]+/g, ' '), text: rendered.body, lang: used, englishMissing: missing,
  };
}

module.exports = {
  OUTSIDE_STAY_TEMPLATE_KEYS, AUTOMATIC_KEYS, SESSION_BOOKING, VOUCHER_USE, VOUCHER_RECEIPT, VOUCHER_LINK, VISIT_LINK, renderOutsideMail, houseVars,
};
