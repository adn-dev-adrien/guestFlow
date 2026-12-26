// specs/settings/settings-rationalization.md rule 43 — the summary's option count is the number the « Options » tab lists:
// the per-property early / late options and the hidden cancellation insurance are not counted.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { bootstrap } = require('../db/bootstrap');
const catalogueFacts = require('../domains/settings/ports/catalogueFacts');

test('rule 43: countActiveOptions leaves out early / late options, the unoffered insurance and the archived', () => {
  const db = bootstrap(new Database(':memory:'));
  db.prepare('DELETE FROM options').run();
  const add = (title, extra = '') => db.prepare(`INSERT INTO options (title, priceType, price ${extra ? ', ' + extra.split('=')[0] : ''}) VALUES (?, 'per_stay', 1 ${extra ? ', ' + extra.split('=')[1] : ''})`).run(title);
  add('Bois');
  add('Draps');
  add('Arrivée anticipée', "autoOptionType='early_check_in'");
  add('Départ tardif', "autoOptionType='late_check_out'");
  add('Assurance', 'isCancellationInsurance=1');
  add('Rangé', "archivedAt='2026-01-01'"); // date-literal-ok: an archive stamp nothing compares with today
  assert.equal(catalogueFacts.countActiveOptions(db), 2);
  db.close();
});
