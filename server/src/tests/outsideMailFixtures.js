// Shared fixture of the suites of the e-mails of no stay (specs/emails/outside-stay-email-log.md): a stand-in for `ctx.mail.sendTemplate` that renders the SHIPPED default template the way the core
// does, so a suite reads the letter as the customer would (`subject`, `text`) and keeps asserting on it.
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { renderOutsideMail } = require('../domains/emails/utils/outsideMailTemplates');

/** `mail` as a plugin hands it to `sendTemplate` → `{ to, subject, text, lang, attachments, key, record, stableKey }`. */
function renderLikeCore(mail, { template = null, settings = {} } = {}) {
  const shipped = template || DEFAULT_TEMPLATES.find((t) => t.stableKey === mail.stableKey);
  if (!shipped) throw new Error(`no shipped template ${mail.stableKey}`);
  const rendered = renderOutsideMail(shipped, {
    lang: mail.lang, vars: mail.vars, flags: mail.flags, onEnglishMissing: mail.onEnglishMissing || 'french', settings,
  });
  return {
    stableKey: mail.stableKey, to: mail.to, subject: rendered.subject, text: rendered.text, lang: rendered.lang, attachments: mail.attachments, key: mail.key, record: mail.record,
  };
}

module.exports = { renderLikeCore };
