/**
 * The J-2 the operator rewrote by hand still asks for the arrival hour by reply (specs/guest-app/guest-app-arrival-time.md rule 29bis). A stored J-2 that
 * has no app block yet and holds ONE « - » line asking for the hour (« vers quelle heure » / « when you expect to arrive ») gets that line wrapped: the
 * app's sentence when the stay has its link, the operator's own words, unchanged, when it has not. FR and EN independently; every other character
 * stays; `updatedAt` moves only when a column changed.
 */

const APP_BLOCK = '{{#if hasArrivalTimeAppParagraph}}{{arrivalTimeAppParagraph}}{{/if}}';
const ASKS_HOUR = /^- [^\n{}]*(?:vers quelle heure|when you expect to arrive)[^\n{}]*$/gim;

const wrapped = (text) => {
  if (typeof text !== 'string' || text.includes('hasArrivalTimeAppParagraph')) return text;
  const lines = text.match(ASKS_HOUR);
  if (!lines || lines.length !== 1) return text;
  return text.replace(lines[0], `${APP_BLOCK}{{#if hasArrivalTimeParagraph}}${lines[0]}{{/if}}`);
};

/** → the number of rows rewritten (0 or 1). */
function runJ2CustomArrivalTimeLineMigration(database) {
  const row = database.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'arrival_reminder_1d'").get();
  if (!row) return 0;
  const body = wrapped(row.body);
  const bodyEn = wrapped(row.bodyEn);
  if (body === row.body && bodyEn === row.bodyEn) return 0;
  database.prepare("UPDATE email_templates SET body = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?").run(body, bodyEn, row.id);
  return 1;
}

module.exports = { runJ2CustomArrivalTimeLineMigration };
