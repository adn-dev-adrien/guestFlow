// specs/accounting/journal-on-bank-credit-day.md rule 13 — the instant a month was FIRST downloaded is kept: a later download of the same month never moves it,
// and a database stamped before the field existed reads its last download as that month's stamp.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { readCsvExports, storeLastCsvExport, LAST_CSV_EXPORT_KEY, PLUGIN_ID } = require('../settings');

const freshDb = () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE plugin_settings (plugin_id TEXT, key TEXT, value TEXT, updated_at TEXT, PRIMARY KEY (plugin_id, key))');
  return db;
};

test('rule 13 — the first download of a month is the stamp; other months add theirs', () => {
  const db = freshDb();
  const first = new Date(2026, 11, 1, 10, 0);
  storeLastCsvExport(db, '2026-11', first);
  storeLastCsvExport(db, '2026-11', new Date(2026, 11, 5, 9, 0));
  storeLastCsvExport(db, '2026-12', new Date(2027, 0, 2, 9, 0));
  assert.deepEqual(readCsvExports(db), { '2026-11': first.getTime(), '2026-12': new Date(2027, 0, 2, 9, 0).getTime() });
});

test('rule 13 — a row written before the field existed counts its last download', () => {
  const db = freshDb();
  db.prepare('INSERT INTO plugin_settings (plugin_id, key, value) VALUES (?, ?, ?)').run(PLUGIN_ID, LAST_CSV_EXPORT_KEY, JSON.stringify({ at: '2026-12-01T10:00', month: '2026-11' })); // date-literal-ok — a stored stamp read back, never compared with today
  assert.deepEqual(readCsvExports(db), { '2026-11': new Date(2026, 11, 1, 10, 0).getTime() });
  assert.deepEqual(readCsvExports(freshDb()), {});
});
