// specs/reservations/reservation-save-keeps-pricing.md rule 4 + specs/tech/migrations-baseline.md — `complementCollectedTax` and
// its three triggers live in schema.sql (a fresh install) and reach an upgraded database too, once each.

process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');

const db = require('../database');

const TRIGGERS = [
  'reservations_clear_complement_collected_tax',
  'reservations_stamp_complement_collected_tax',
  'reservations_stamp_complement_collected_tax_insert',
];
const triggersOf = (database) => database.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'reservations_%complement_collected_tax%' ORDER BY name").all().map((r) => r.name);

test('a fresh install has the column and exactly the three triggers', () => {
  assert.ok(db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'complementCollectedTax'));
  assert.deepEqual(triggersOf(db), TRIGGERS);
});

function insertStay(extra) {
  db.prepare("INSERT OR IGNORE INTO properties (id, name) VALUES (1, 'Gîte')").run();
  db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName) VALUES (1, 'A', 'B')").run();
  const columns = ['propertyId', 'clientId', 'startDate', 'endDate', 'complementPaid', 'touristTaxTotal', ...Object.keys(extra)];
  const values = [1, 1, '2026-08-10', '2026-08-13', 1, 5, ...Object.values(extra)];
  const id = db.prepare(`INSERT INTO reservations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...values).lastInsertRowid;
  return db.prepare('SELECT complementCollectedTax AS tax FROM reservations WHERE id = ?').get(id).tax;
}

test('an insert already collected is stamped with its tax, and an explicit value is kept', () => {
  assert.equal(insertStay({}), 5);
  assert.equal(insertStay({ complementCollectedTax: 3.3 }), 3.3);
});
