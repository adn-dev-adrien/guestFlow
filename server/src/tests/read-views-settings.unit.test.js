/**
 * specs/tech/owner-read-views.md rule 17 item 2 — the settings domain publishes its read views; a join through one keeps the
 * plan of the join on the tables.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/settings/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);

test('the settings views exist after bootstrap, with a column list that is a subset of their table', () => {
  const db = freshDb();
  assert.deepEqual(views.map((v) => v.name).sort(), ['read_app_settings', 'read_terms_acceptances', 'read_terms_versions', 'read_user_roles', 'read_users']);
  for (const { name } of views) {
    const table = name.replace(/^read_/, '');
    const exposed = columnsOf(db, name);
    assert.ok(exposed.length > 0, name);
    for (const column of exposed) assert.ok(columnsOf(db, table).includes(column), `${name}.${column}`);
  }
});

test('read_users never exposes a credential or a note', () => {
  assert.deepEqual(columnsOf(freshDb(), 'read_users').sort(), ['email', 'firstName', 'id', 'isActive', 'isSupportAccount', 'lastName']);
});

// specs/tech/prune-run-migrations.md rule 15 — the legacy columns the plugins moved into their own settings are gone from the view.
test('read_app_settings carries the core settings only', () => {
  assert.deepEqual(columnsOf(freshDb(), 'read_app_settings').sort(), [
    'bookedConfirmationOrder', 'companyName', 'directDepositEnabled', 'fiscalYearEndMonth', 'id', 'quoteValidityDays', 'revenueGoals',
    'vatFranchiseThreshold', 'vatFranchiseThresholdSetAt', 'vatRate',
  ]);
});

test('a join through the settings views has the plan of the join on the tables', () => {
  const db = freshDb();
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail);
  const onTables = `SELECT DISTINCT u.id FROM users u JOIN user_roles r ON r.userId = u.id WHERE u.isActive = 1 AND r.role = 'admin'`;
  const onViews = `SELECT DISTINCT u.id FROM read_users u JOIN read_user_roles r ON r.userId = u.id WHERE u.isActive = 1 AND r.role = 'admin'`;
  const viewPlan = plan(onViews);
  assert.ok(!viewPlan.some((line) => /CO-ROUTINE|MATERIALIZE/.test(line)), viewPlan.join(' | '));
  assert.equal(normalisePlan(viewPlan.join('\n'), onViews), normalisePlan(plan(onTables).join('\n'), onTables));
});

test('a lookup of terms through a view stays on the table index', () => {
  const db = freshDb();
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail);
  const onViews = 'SELECT v.version FROM read_terms_acceptances a JOIN read_terms_versions v ON v.id = a.termsVersionId WHERE a.reservationId = 1';
  const onTables = onViews.replace(/read_/g, '');
  const viewPlan = plan(onViews);
  assert.ok(!viewPlan.some((line) => /CO-ROUTINE|MATERIALIZE/.test(line)), viewPlan.join(' | '));
  assert.equal(normalisePlan(viewPlan.join('\n'), onViews), normalisePlan(plan(onTables).join('\n'), onTables));
});
