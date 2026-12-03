/**
 * The J-2 reminder tells the guests to give their arrival hour in the app when their stay has a link of it (specs/guest-app/guest-app-arrival-time.md rules 27-29).
 * A stored J-2 template that still holds the former sentence EXACTLY, in French or in English, gets the new block in its place; every other character is untouched,
 * and a template whose sentence was rewritten by hand is left alone. `updatedAt` moves only when a column changed.
 */

const BLOCK = '{{#if hasArrivalTimeAppParagraph}}{{arrivalTimeAppParagraph}}{{/if}}{{#if hasArrivalTimeParagraph}}{{arrivalTimeParagraph}}{{/if}}';
const FR = '- Pouvez-vous nous dire vers quelle heure vous pensez arriver ? Un simple mot en réponse à ce mail suffit.';
const EN = '- Could you tell us roughly when you expect to arrive? A simple reply to this email is enough.';

const swap = (text, line) => (typeof text === 'string' ? text.split(line).join(BLOCK) : text);

/** → the number of rows rewritten (0 or 1). */
function runJ2ArrivalTimeLineMigration(database) {
  const row = database.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'arrival_reminder_1d'").get();
  if (!row) return 0;
  const body = swap(row.body, FR);
  const bodyEn = swap(row.bodyEn, EN);
  if (body === row.body && bodyEn === row.bodyEn) return 0;
  database.prepare("UPDATE email_templates SET body = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?").run(body, bodyEn, row.id);
  return 1;
}

module.exports = { runJ2ArrivalTimeLineMigration, BLOCK };
