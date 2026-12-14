// specs/tech/architecture-boundaries.md rule 15, specs/pricing/pricing-components.md rule 74 — the every-boot repair of the stay-level
// allocations writes the allocation of a paid stay that holds none, and nothing on a stay that has them.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, fiche, pay, S, NO_ACOMPTE, TODAY } = require('./moneyLedgerFixture');
const { backfillStayLevelAllocations } = require('../domains/payments/utils/paymentAllocationsSync');

const allocationsOf = (id) => db.prepare('SELECT origin, kind FROM payment_allocations WHERE documentRef = ?').all(`reservation:${id}`);

test('rule 15 — a paid stay with no allocation gets its stay-level rows once', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct');
  db.prepare('UPDATE reservations SET balancePaid = 1, balancePaidDate = ? WHERE id = ?').run(TODAY, id);
  db.prepare('DELETE FROM payment_allocations WHERE documentRef = ?').run(`reservation:${id}`);
  db.prepare('DELETE FROM payment_allocations_dirty').run();
  assert.ok(backfillStayLevelAllocations(db) >= 1);
  const rows = allocationsOf(id);
  assert.ok(rows.length >= 1 && rows.every((r) => r.origin === 'backfill' && r.kind === 'payment'));
  assert.equal(backfillStayLevelAllocations(db), 0, 'a second run changes nothing');
});

test('rule 15 — a stay whose payment the application allocated is left as it is', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct');
  pay(id, S);
  const before = allocationsOf(id);
  assert.ok(before.length >= 1);
  backfillStayLevelAllocations(db);
  assert.deepEqual(allocationsOf(id), before);
});
