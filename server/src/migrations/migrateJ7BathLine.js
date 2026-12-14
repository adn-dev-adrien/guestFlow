/**
 * The J-7 reminder never calls the bath session « offerte » / « complimentary » (specs/emails/guest-email-sequence.md rule 38, specs/guest-app/guest-app.md rule 70; loop R33, RR2-18).
 * The shipped default and the guest-app import script already say « votre séance de bain nordique, »; this brings a stored template that still carries the old exact phrase
 * to the same wording. Idempotent and scoped: only the two exact phrases are replaced, in `arrival_reminder_7d` alone, and `updatedAt` moves only when a column changed.
 */

const FR = ['votre séance de bain nordique offerte,', 'votre séance de bain nordique,'];
const EN = ['your complimentary nordic bath session,', 'your nordic bath session,'];

/** → the number of rows rewritten (0 or 1). */
function runJ7BathLineMigration(database) {
  const row = database.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'arrival_reminder_7d'").get();
  if (!row) return 0;
  const body = typeof row.body === 'string' ? row.body.split(FR[0]).join(FR[1]) : row.body;
  const bodyEn = typeof row.bodyEn === 'string' ? row.bodyEn.split(EN[0]).join(EN[1]) : row.bodyEn;
  if (body === row.body && bodyEn === row.bodyEn) return 0;
  database.prepare("UPDATE email_templates SET body = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?").run(body, bodyEn, row.id);
  return 1;
}

module.exports = { runJ7BathLineMigration };
