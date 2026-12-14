// specs/hosting/self-update-and-releases.md rule 39 (amends rule 31) — an automatic rollback runs the previous
// release on the migrated database, so a migration may add, never rename or drop. The guard:
//   every column the v3.18.0 schema holds is still there on a current install (generic: a future
//      rename or drop of ANY core column fails here);
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const floor = require('./fixtures/rollback-floor-v3.18.0-schema.json');

test('rule 39 - every column of the v3.18.0 schema survives on a current install', () => {
  const lost = [];
  for (const [table, columns] of Object.entries(floor)) {
    const have = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (have.length === 0) lost.push(`${table} (table)`);
    for (const column of columns) if (!have.includes(column)) lost.push(`${table}.${column}`);
  }
  assert.deepEqual(lost, []);
});

