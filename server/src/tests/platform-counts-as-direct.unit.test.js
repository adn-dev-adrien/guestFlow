// specs/plugins/plugins-phase-p-productisation.md rule 19 — a platform counts as a direct sale by an attribute,
// not by its name: `direct` always, the others when the operator says so, read again on every save.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const {
  isDirectChannel, setDirectChannels, refreshDirectChannels, registerDirectChannelSql,
} = require('../domains/catalogue/utils/platformNameFormat');
const { testDb, insertRow } = require('./testDb');

function db() {
  const d = testDb();
  for (const name of ['direct', 'lodgify', 'airbnb']) insertRow(d, 'platforms', { name });
  return d;
}

test.afterEach(() => setDirectChannels([]));

test('without the attribute, only `direct` (and an empty platform) is direct — Lodgify is a platform like any other', () => {
  refreshDirectChannels(db());
  assert.equal(isDirectChannel('direct'), true);
  assert.equal(isDirectChannel(''), true);
  assert.equal(isDirectChannel(null), true);
  assert.equal(isDirectChannel('Lodgify'), false);
});

test('a platform marked « Compté comme vente directe » is direct, whatever its case', () => {
  const d = db();
  d.prepare("UPDATE platforms SET countsAsDirect = 1 WHERE name = 'lodgify'").run();
  refreshDirectChannels(d);
  assert.equal(isDirectChannel('Lodgify'), true);
  assert.equal(isDirectChannel(' lodgify '), true);
  assert.equal(isDirectChannel('airbnb'), false);
});

test('the SQL reads follow the same set, read at query time', () => {
  const d = db();
  registerDirectChannelSql(d);
  registerDirectChannelSql(d);
  const count = () => d.prepare('SELECT COUNT(*) AS n FROM platforms WHERE is_direct_channel(name) = 1').get().n;
  refreshDirectChannels(d);
  assert.equal(count(), 1);
  d.prepare("UPDATE platforms SET countsAsDirect = 1 WHERE name = 'lodgify'").run();
  refreshDirectChannels(d);
  assert.equal(count(), 2, 'no restart needed');
});

test('a database without the column counts `direct` alone', () => {
  const d = new Database(':memory:');
  // legacy schema: the subject is a platforms table that lacks the countsAsDirect column
  d.exec('CREATE TABLE platforms (id INTEGER PRIMARY KEY, name TEXT)');
  setDirectChannels(['lodgify']);
  refreshDirectChannels(d);
  assert.equal(isDirectChannel('lodgify'), false);
});
