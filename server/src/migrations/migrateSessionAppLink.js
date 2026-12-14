/**
 * One-shot (specs/guest-app/guest-app-bath-session-access.md rule 3): the two confirmations a bath visitor gets — `session_booking_confirmation` and `voucher_use_confirmation` — gain the sentence
 * that gives the link of « Mon bain ». A template is rewritten only where every stored field is still, byte for byte, the previous default; a reworded one is left as the operator wrote it
 * (the variable `{{sessionAppUrl}}` stays available to add by hand).
 */

const { DEFAULT_TEMPLATES, sessionConfirmationBody } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const PREVIOUS_BODIES = Object.freeze({
  session_booking_confirmation: { body: sessionConfirmationBody({ en: false, voucher: false, app: false, paidLine: false }), bodyEn: sessionConfirmationBody({ en: true, voucher: false, app: false, paidLine: false }) },
  voucher_use_confirmation: { body: sessionConfirmationBody({ en: false, voucher: true, app: false, paidLine: false }), bodyEn: sessionConfirmationBody({ en: true, voucher: true, app: false, paidLine: false }) },
});

function runSessionAppLinkMigration(db) {
  let rewritten = 0;
  for (const [stableKey, previous] of Object.entries(PREVIOUS_BODIES)) {
    const row = db.prepare('SELECT id, body, bodyEn FROM email_templates WHERE stableKey = ?').get(stableKey);
    const target = DEFAULT_TEMPLATES.find((template) => template.stableKey === stableKey);
    if (!row || !target || row.body !== previous.body || String(row.bodyEn || '') !== previous.bodyEn) continue;
    db.prepare("UPDATE email_templates SET body = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?").run(target.body, target.bodyEn, row.id);
    rewritten += 1;
  }
  return rewritten;
}

module.exports = { runSessionAppLinkMigration, PREVIOUS_BODIES };
