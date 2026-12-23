/**
 * specs/guest-app/guest-app-early-late-booking.md rule 23 — a stored confirmation template that still holds the default « Départ » line gets the conditional stay-hours
 * paragraph after it, once, in French and English (`confirmation_stay_hours_line_v1`). A line rewritten by hand is left alone.
 */
const ledger = require('../../../db/migrationLedger');

const NAME = 'confirmation_stay_hours_line_v1';
const PARAGRAPH = '{{#if hasStayHoursParagraph}}{{stayHoursParagraph}}\n{{/if}}';
const FR = '- Départ : le {{departureDateLabel}} avant {{checkOutLabel}}\n';
const EN = '- Departure: {{departureDateLabel}} before {{checkOutLabel}}\n';

const withParagraph = (body, line) => (typeof body === 'string' && body.includes(line) && !body.includes('stayHoursParagraph') ? body.replace(line, `${line}${PARAGRAPH}`) : body);

function run(db) {
  if (ledger.isRecorded(db, NAME)) return;
  const rows = db.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'reservation_confirmation'").all();
  const update = db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE id = ?');
  for (const row of rows) {
    const body = withParagraph(row.body, FR);
    const bodyEn = withParagraph(row.bodyEn, EN);
    if (body !== row.body || bodyEn !== row.bodyEn) update.run(body, bodyEn, row.id);
  }
  ledger.record(db, NAME);
}

module.exports = { run, NAME };
