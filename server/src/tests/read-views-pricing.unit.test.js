/**
 * specs/tech/owner-read-views.md rule 17 item 5 — the pricing domain publishes the two views its outside readers use; a read
 * through a view keeps the plan of the read on the table, and no foreign model reads a pricing table any more.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/pricing/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
const plan = (db, sql, params = []) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((r) => r.detail).join('\n');

test('pricing publishes the two views its outside readers use, none for tariff_change_events', () => {
  assert.deepEqual(views.map((v) => v.name).sort(), ['read_reservation_stay_lines', 'read_tourist_tax_fall_entries']);
});

// owner-read-views rule 3: only the columns the readers name.
test('the views carry the columns their readers name', () => {
  const db = freshDb();
  assert.deepEqual(columnsOf(db, 'read_reservation_stay_lines'), ['id', 'reservationId', 'kind']);
  assert.deepEqual(columnsOf(db, 'read_tourist_tax_fall_entries'), ['id', 'reservationId', 'entryDate', 'amountCents']);
});

// owner-read-views rule 9: the same statement text on the view and on the table has the same plan.
test('the stay-line read and the fall-entry month read keep their plan through the views', () => {
  const db = freshDb();
  const lines = 'SELECT id, kind FROM read_reservation_stay_lines WHERE reservationId = 1';
  const falls = `SELECT e.id FROM read_tourist_tax_fall_entries e JOIN reservations r ON r.id = e.reservationId
    WHERE e.entryDate >= ? AND e.entryDate < ? ORDER BY e.entryDate, e.id`;
  for (const [onViews, params] of [[lines, []], [falls, ['from', 'to']]]) {
    const onTables = onViews.replace(/read_(reservation_stay_lines|tourist_tax_fall_entries)/g, '$1');
    const viewPlan = plan(db, onViews, params);
    assert.ok(!/CO-ROUTINE|MATERIALIZE/.test(viewPlan), viewPlan);
    assert.equal(normalisePlan(viewPlan, onViews), normalisePlan(plan(db, onTables, params), onTables));
  }
});

test('a row written to a pricing table is read back through its view', () => {
  const db = freshDb();
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  const stay = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property).lastInsertRowid;
  // date-literal-ok: the sale stamp is only read back, no rule compares it with today
  db.prepare("INSERT INTO reservation_stay_lines (reservationId, kind, label, totalCents, vatClass, soldAt) VALUES (?, 'accommodation', 'Hébergement', 10000, 'lodging', '2027-01-10')").run(stay);
  // date-literal-ok: the entry is only read back, no rule compares it with today
  db.prepare("INSERT INTO tourist_tax_fall_entries (reservationId, entryDate, amountCents) VALUES (?, '2027-01-11', 250)").run(stay);
  assert.deepEqual(db.prepare('SELECT id, kind FROM read_reservation_stay_lines WHERE reservationId = ?').all(stay).map((r) => r.kind), ['accommodation']);
  assert.equal(db.prepare('SELECT COALESCE(SUM(amountCents), 0) AS total FROM read_tourist_tax_fall_entries WHERE reservationId = ?').get(stay).total, 250);
});

test('no model, port or plugin outside the pricing domain names a pricing table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const pattern = /\b(FROM|JOIN)\s+(tourist_tax_fall_entries|tariff_change_events|reservation_stay_lines)\b/;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', 'pricing'].includes(entry.name) && !file.includes(`${path.sep}apps${path.sep}`)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8'))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  assert.deepEqual(offenders, []);
});
