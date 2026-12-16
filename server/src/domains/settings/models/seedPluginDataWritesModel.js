/**
 * SQL of server/scripts/seed-plugin-data.js that writes the settings row (specs/tech/architecture-boundaries.md rule 6).
 */

/** The general « Acompte » switch (quote-full-or-installments): off, a sent quote carries no deposit and its open link is cancelled at once. */
function enableDirectDeposit(db) {
  return db.prepare('UPDATE app_settings SET directDepositEnabled = 1').run();
}

module.exports = { enableDirectDeposit };
