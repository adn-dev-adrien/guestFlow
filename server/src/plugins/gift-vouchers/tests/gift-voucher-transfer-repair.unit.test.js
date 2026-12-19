// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 6 — the quotes a transfer converted before rule 5 are repaired once: the hold becomes the missing `redeem`,
// the paid buckets carry the voucher line beside the transfer line, no amount a guest paid moves, and the second boot finds nothing to do.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const fx = require('./redemptionFixture');
const devisModel = require('../../../domains/devis/models/devisModel');
const settlementsModel = require('../../../domains/payments/models/paymentSettlementsModel');
const repair = require('../../../migrations/steps/prepaidHoldRepair');

const {
  db, api, goLive, issueVoucher, seedQuote, hold,
} = fx;

const quotes = devisModel.buildModel(db);
const movementsOf = (voucherId) => api.movements.list(voucherId).map((m) => [m.kind, m.amountCents]);
const noLog = () => {};

/** What the old transfer path left: the quote converted, both buckets flagged paid, the hold still open. */
function convertedByOldTransfer(deposit, balance, cents, voucherCode) {
  const quote = seedQuote({ deposit, balance });
  hold(quote.id, voucherCode, cents);
  const stayId = quotes.convertToReservation(quote.id, { allowConflict: true }).data.reservationId;
  db.prepare("UPDATE reservations SET depositPaid = 1, depositPaidDate = '2026-11-15', balancePaid = 1, balancePaidDate = '2026-11-15' WHERE id = ?").run(stayId); // date-literal-ok: the suite runs on its own clock, never the real today
  return { quote, stayId };
}

test.beforeEach(() => {
  goLive();
  db.prepare("DELETE FROM migrations WHERE name = ?").run(repair.MARKER);
});

test('rule 6 — a stay converted by transfer with its hold still open is repaired: redeem written, paid buckets marked, amounts untouched', () => {
  const { voucherId, code } = issueVoucher(10000);
  const { stayId } = convertedByOldTransfer(80.4, 187.6, 10000, code);
  const before = db.prepare('SELECT depositPaid, balancePaid, depositAmount, balanceAmount FROM reservations WHERE id = ?').get(stayId);
  const repaired = repair.run(db, { log: noLog });
  assert.deepEqual(repaired.map((r) => [r.stayId, r.outcome]), [[stayId, 'settled']]);
  assert.deepEqual(movementsOf(voucherId), [['issue', 10000], ['hold', -10000], ['release', 10000], ['redeem', -10000]]);
  const lines = settlementsModel.listFor(stayId).flatMap((s) => s.tenders.map((t) => [s.targetKey, t.method, t.amountCents]));
  assert.deepEqual(lines, [['deposit', 'prepaid', 8040], ['balance', 'prepaid', 1960], ['balance', 'transfer', 16800]]);
  assert.deepEqual(db.prepare('SELECT depositPaid, balancePaid, depositAmount, balanceAmount FROM reservations WHERE id = ?').get(stayId), before);
});

test('rule 6 — the second boot is a no-op, and nothing to repair is a no-op too', () => {
  const { code } = issueVoucher(10000);
  convertedByOldTransfer(80.4, 187.6, 10000, code);
  assert.equal(repair.run(db, { log: noLog }).length, 1);
  assert.deepEqual(repair.run(db, { log: noLog }), []);
  db.prepare('DELETE FROM migrations WHERE name = ?').run(repair.MARKER);
  assert.deepEqual(repair.run(db, { log: noLog }), [], 'the hold is closed: nothing left to repair');
});

test('rule 6 — a stay that already holds settlements gets the redeem only; a cancelled stay gives the hold back', () => {
  const { voucherId, code } = issueVoucher(30000);
  const kept = convertedByOldTransfer(80.4, 187.6, 5000, code);
  settlementsModel.buildModel(db).insert({
    reservationId: kept.stayId, targetKind: 'bucket', targetKey: 'deposit', paidDate: '2026-11-15', dueCents: 8040, parts: [{ kind: 'deposit', key: 'deposit', amountCents: 8040 }], // date-literal-ok: the suite runs on its own clock, never the real today
    lines: [{ method: 'transfer', amountCents: 8040, internal: false }],
  });
  const cancelled = convertedByOldTransfer(80.4, 187.6, 7000, code);
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(cancelled.stayId);
  const repaired = repair.run(db, { log: noLog }).map((r) => r.outcome).sort();
  assert.deepEqual(repaired, ['redeemed', 'released']);
  assert.deepEqual(settlementsModel.listFor(kept.stayId).map((s) => s.targetKey), ['deposit'], 'no settlement added beside the one the bank wrote');
  assert.equal(api.vouchers.find(voucherId).balanceCents, 30000 - 5000, 'the cancelled stay’s hold is back; the kept stay’s voucher is spent');
});

test('rule 6 — with no live source nothing is done and the marker is not recorded (a later boot, plugin on, repairs)', () => {
  require('../../sdk/registry').reset();
  assert.deepEqual(repair.run(db, { log: noLog }), []);
  assert.equal(Boolean(db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(repair.MARKER)), false);
});
