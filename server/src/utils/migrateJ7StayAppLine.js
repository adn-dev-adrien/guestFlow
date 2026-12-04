/**
 * The J-7 reminder presents the stay app in three short lines (specs/sas/arrival-sas-rework.md rule 18; specs/emails/guest-email-sequence.md rules 38-39):
 * what it does, the link, and « Partagez-la avec tout votre groupe. ». The stored paragraph of Solio's J-7 (operator wording written by a data script, rule 39) is
 * the long one — the link « rien à installer » and its list ending on « quelques autres surprises ». It is replaced only when it still carries those markers,
 * from the `{{#if hasStayApp}}` that opens it to the `{{/if}}` that closes its list; a template an operator rewrote (no markers) is never touched. English and
 * French independently. Idempotent: once replaced, the markers are gone. `updatedAt` moves only when a column changed.
 */

const FR_BLOCK = '{{#if hasStayApp}}Petit déjeuner, repas, bain nordique, portail et domotique : tout se règle depuis votre téléphone.\n{{stayAppUrl}}\nPartagez-la avec tout votre groupe.\n\n{{/if}}';
const EN_BLOCK = '{{#if hasStayApp}}Breakfast, meals, nordic bath, gate and home automation: everything is handled from your phone.\n{{stayAppUrl}}\nShare it with your whole group.\n\n{{/if}}';

const MARKERS = {
  fr: ['rien à installer', 'quelques autres surprises'],
  en: ['nothing to install', 'a few other surprises'],
};

/** → the text with the paragraph replaced, or the text itself when it is not the seeded one. */
function swap(text, lang, block) {
  if (typeof text !== 'string') return text;
  const [first, last] = MARKERS[lang];
  // The live wording opens a sentence with it (« Rien à installer, elle s'ouvre… »): the markers are matched whatever their case.
  const lower = text.toLowerCase();
  const at = lower.length === text.length ? lower.indexOf(first) : -1;
  const end = lower.length === text.length ? lower.indexOf(last) : -1;
  if (at < 0 || end < at || !text.includes('{{stayAppUrl}}')) return text;
  const start = text.lastIndexOf('{{#if hasStayApp}}', at);
  const close = text.indexOf('{{/if}}', end);
  if (start < 0 || close < 0) return text;
  // The paragraph must be one piece: no other sentence of the e-mail between its opening and its end.
  const inner = text.slice(start, close);
  if (inner.split('\n\n').length > 6) return text;
  const after = text.slice(close + '{{/if}}'.length);
  // Flat blocks follow (`{{#if hasStayAppBath}}…{{/if}}`): they belong to the list and go with it, up to the first blank line outside a block.
  let rest = after;
  for (;;) {
    const next = /^\n?\{\{#if hasStayApp(?:Bath|Shop|ShopOnly)?\}\}[^]*?\{\{\/if\}\}/.exec(rest);
    if (!next) break;
    rest = rest.slice(next[0].length);
  }
  return `${text.slice(0, start)}${block}${rest.replace(/^\n+/, '')}`;
}

/** → the number of rows rewritten (0 or 1). */
function runJ7StayAppLineMigration(database) {
  const row = database.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'arrival_reminder_7d'").get();
  if (!row) return 0;
  const body = swap(row.body, 'fr', FR_BLOCK);
  const bodyEn = swap(row.bodyEn, 'en', EN_BLOCK);
  if (body === row.body && bodyEn === row.bodyEn) return 0;
  database.prepare("UPDATE email_templates SET body = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?").run(body, bodyEn, row.id);
  return 1;
}

module.exports = { runJ7StayAppLineMigration, FR_BLOCK, EN_BLOCK };
