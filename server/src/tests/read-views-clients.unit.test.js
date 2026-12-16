/**
 * the owner-read-views spec rule 17 item 3 — the clients domain publishes `read_clients`; a join through it keeps the
 * plan of the join on the table, and no foreign model reads the table any more.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/clients/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);

test('the clients domain publishes read_clients, every column of the table', () => {
  const db = freshDb();
  assert.deepEqual(views.map((v) => v.name), ['read_clients']);
  assert.deepEqual(columnsOf(db, 'read_clients').sort(), columnsOf(db, 'clients').sort());
});

// owner-read-views rule 3: the fiche of a quote returns the whole client row, the e-mail graphs pass it whole to the templates.
test('read_clients carries the columns the e-mail graphs, the quote fiche and the plugins read', () => {
  const exposed = columnsOf(freshDb(), 'read_clients');
  for (const column of ['firstName', 'lastName', 'email', 'phone', 'emailLanguage', 'isPassage', 'streetNumber', 'street', 'postalCode', 'city', 'address', 'postStayEmailsDisabled', 'marketingUnsubscribedAt', 'emailPreferencesToken']) {
    assert.ok(exposed.includes(column), column);
  }
});

test('a row written to clients is read back through the view', () => {
  const db = freshDb();
  const id = Number(db.prepare("INSERT INTO clients (lastName, firstName, email, emailLanguage) VALUES ('Durand', 'Léa', 'lea@example.org', 'en')").run().lastInsertRowid);
  assert.deepEqual(
    db.prepare('SELECT lastName, firstName, email, emailLanguage, isPassage FROM read_clients WHERE id = ?').get(id),
    { lastName: 'Durand', firstName: 'Léa', email: 'lea@example.org', emailLanguage: 'en', isPassage: 0 },
  );
});

test('a stay joined to its client through the view has the plan of the join on the tables', () => {
  const db = freshDb();
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail);
  const onViews = `SELECT r.id, c.firstName, c.lastName FROM reservations r JOIN read_clients c ON c.id = r.clientId
    WHERE (LOWER(c.firstName || ' ' || c.lastName) LIKE '%du%' OR r.reservationNumber LIKE '%du%') ORDER BY r.startDate DESC LIMIT 20`;
  const onTables = onViews.replace(/read_clients/g, 'clients');
  const viewPlan = plan(onViews);
  assert.ok(!viewPlan.some((line) => /CO-ROUTINE|MATERIALIZE/.test(line)), viewPlan.join(' | '));
  assert.equal(normalisePlan(viewPlan.join('\n'), onViews), normalisePlan(plan(onTables).join('\n'), onTables));
});

test('no model or plugin outside the clients domain reads the clients table', () => {
  const root = path.join(__dirname, '..');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', 'clients'].includes(entry.name) && !file.includes(`${path.sep}apps${path.sep}`)) walk(file);
      } else if (entry.name.endsWith('.js') && /\b(FROM|JOIN)\s+(clients|client_history)\b/.test(fs.readFileSync(file, 'utf8'))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  assert.deepEqual(offenders, []);
});
