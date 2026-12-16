// specs/tech/owner-read-views.md rule 9 — `server/scripts/query-plan-compare.cjs`: identical plans pass, a swapped join order, a view
// statement the master log does not hold and a comparison of nothing all fail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compare, failed } = require('../../scripts/query-plan-compare.cjs');

const masterSql = 'SELECT c.id FROM clients c JOIN reservations r ON r.clientId = c.id WHERE c.id = ?';
const branchSql = 'SELECT c.id FROM read_clients c JOIN reservations r ON r.clientId = c.id WHERE c.id = ?';
const plan = (...lines) => lines.join('\n');
const clientsFirst = plan('SEARCH c USING INTEGER PRIMARY KEY (rowid=?)', 'SEARCH r USING INDEX idx_reservations_clientId (clientId=?)');
const reservationsFirst = plan('SCAN r', 'SEARCH c USING INTEGER PRIMARY KEY (rowid=?)');

test('the same plan through the view and on the table passes', () => {
  const r = compare([{ sql: masterSql, plan: clientsFirst }], [{ sql: branchSql, plan: clientsFirst }]);
  assert.equal(r.rewritten, 1);
  assert.equal(failed(r), false);
});

test('a swapped join order fails', () => {
  const r = compare([{ sql: masterSql, plan: clientsFirst }], [{ sql: branchSql, plan: reservationsFirst }]);
  assert.equal(r.differing.length, 1);
  assert.equal(failed(r), true);
});

test('a statement that reads a view with no master counterpart fails', () => {
  const r = compare([{ sql: masterSql, plan: clientsFirst }], [{ sql: branchSql, plan: clientsFirst }, { sql: 'SELECT id FROM read_clients', plan: 'SCAN read_clients' }]);
  assert.equal(r.unmatched.length, 1);
  assert.equal(failed(r), true);
});

test('a view statement with a null plan fails', () => {
  const r = compare([{ sql: masterSql, plan: clientsFirst }], [{ sql: branchSql, plan: null }]);
  assert.equal(r.unmatched.length, 1);
  assert.equal(failed(r), true);
});

test('nothing compared fails', () => {
  assert.equal(failed(compare([], [])), true);
  assert.equal(failed(compare([{ sql: 'SELECT 1 FROM clients', plan: 'SCAN clients' }], [{ sql: 'SELECT 1 FROM clients', plan: 'SCAN clients' }])), true);
});

test('several master plans for one text are reported, and the branch passes when it equals one of them', () => {
  const r = compare([{ sql: masterSql, plan: clientsFirst }, { sql: masterSql, plan: reservationsFirst }], [{ sql: branchSql, plan: reservationsFirst }]);
  assert.equal(r.ambiguousInMaster.length, 1);
  assert.equal(failed(r), false);
});

test('a bloom filter named by its alias on master and by its table through the view is the same plan', () => {
  const r = compare(
    [{ sql: masterSql, plan: plan('SCAN r', 'BLOOM FILTER ON c (id=?)', 'SEARCH c USING INTEGER PRIMARY KEY (rowid=?)') }],
    [{ sql: branchSql, plan: plan('SCAN r', 'BLOOM FILTER ON clients (id=?)', 'SEARCH clients USING INTEGER PRIMARY KEY (rowid=?)') }],
  );
  assert.equal(failed(r), false);
});
