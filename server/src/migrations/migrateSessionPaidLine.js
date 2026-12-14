/**
 * One-shot (specs/guest-app/guest-app-bath-session-access.md rule 4): the website confirmation `session_booking_confirmation` prints « Réglé en ligne » only when something was paid online
 * (`{{#if hasSessionPaid}}`), so the confirmation the operator sends for a booking made on the phone no longer claims a payment. A template is rewritten only where every stored field is still,
 * byte for byte, the previous default; a reworded one is left as the operator wrote it.
 */

const { DEFAULT_TEMPLATES, sessionConfirmationBody } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const STABLE_KEY = 'session_booking_confirmation';
const PREVIOUS = Object.freeze({
  body: sessionConfirmationBody({ en: false, voucher: false, paidLine: false }),
  bodyEn: sessionConfirmationBody({ en: true, voucher: false, paidLine: false }),
});

function runSessionPaidLineMigration(db) {
  const row = db.prepare('SELECT id, body, bodyEn FROM email_templates WHERE stableKey = ?').get(STABLE_KEY);
  const target = DEFAULT_TEMPLATES.find((template) => template.stableKey === STABLE_KEY);
  if (!row || !target || row.body !== PREVIOUS.body || String(row.bodyEn || '') !== PREVIOUS.bodyEn) return 0;
  db.prepare("UPDATE email_templates SET body = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?").run(target.body, target.bodyEn, row.id);
  return 1;
}

module.exports = { runSessionPaidLineMigration, PREVIOUS };
