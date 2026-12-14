// The stored trop-perçu of a stay in euros, through the one formula of specs/pricing/pricing-components.md §3 rule 76 (the stay's
// allocations less its stored total): what the suites read where they used to hand a row to the pure function.
// The suites state a stay by its stored paid buckets, so the helper derives the stay-level allocations they stand for, once per
// database, the way the boot backfill did before the releases up to v4.30.0 were pruned (specs/tech/migrations-baseline.md).
const { overpayment } = require('../../domains/pricing/utils/pricing/refunds/overpayment');
const { overpaymentContext } = require('../../domains/finance/models/refundInputModel');
const { paymentRowsOfStay } = require('../../domains/payments/utils/paymentAllocationsSync');

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const columnsOf = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
const hasColumns = (db, table, names) => hasTable(db, table) && names.every((name) => columnsOf(db, table).has(name));

// ── PA — the allocations of the per-line truth, and the refunds as negative rows ─────────────────────────────────────
function backfillAllocations(db, { stayLevel = false } = {}) {
  if (!hasTable(db, 'payment_allocations') || !hasColumns(db, 'reservations', ['kind'])) return 0;
  const stays = db.prepare("SELECT * FROM reservations WHERE kind IN ('reservation', 'cancelled')").all();
  const existing = db.prepare("SELECT 1 FROM payment_allocations WHERE documentRef = ? AND paymentRef = ? AND kind = 'payment' LIMIT 1");
  const insert = db.prepare(`INSERT OR IGNORE INTO payment_allocations (paymentRef, documentRef, lineRef, amountCents, kind, at, refundId, books, origin)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'backfill')`);
  let changed = 0;
  for (const stay of stays) {
    const documentRef = `reservation:${stay.id}`;
    const rows = paymentRowsOfStay(db, stay, { stayLevel });
    // A payment already allocated (by an earlier run, or by the application itself) is never written twice.
    const fresh = [...new Set(rows.map((row) => row.paymentRef))].filter((paymentRef) => !existing.get(documentRef, paymentRef));
    for (const row of rows.filter((r) => fresh.includes(r.paymentRef))) {
      changed += insert.run(row.paymentRef, documentRef, row.lineRef, row.amountCents, 'payment', row.at, null, row.books).changes;
    }
  }
  if (!stayLevel) changed += backfillRefundAllocations(db);
  return changed;
}

/**
 * The stay-level rows of the paid buckets, notes and installments no per-line truth describes (rule 74). Needs the models for
 * the tourist-tax routing, so it runs beside `backfillRefundNettings`, once the application is up. Writes nothing already
 * allocated; a second run changes nothing.
 */
function backfillStayLevelAllocations(db) {
  return backfillAllocations(db, { stayLevel: true });
}

// A refund is a negative allocation per line, naming no payment when none is derivable (Q-B5). The requalification avoir
// moves no money and writes none (Q-B6); a withheld commission goes to the guest nowhere.
function backfillRefundAllocations(db) {
  if (!hasTable(db, 'reservation_refunds') || !hasColumns(db, 'reservation_refund_lines', ['lineRef'])) return 0;
  const insert = db.prepare(`INSERT OR IGNORE INTO payment_allocations (paymentRef, documentRef, lineRef, amountCents, kind, at, refundId, books, origin)
    VALUES (NULL, ?, ?, ?, 'refund', ?, ?, ?, 'backfill')`);
  let changed = 0;
  for (const refund of db.prepare("SELECT id, reservationId, refundDate, method FROM reservation_refunds WHERE method <> 'retained' ORDER BY id").all()) {
    const byLine = new Map();
    for (const line of db.prepare("SELECT lineRef, amountCents FROM reservation_refund_lines WHERE refundId = ? AND COALESCE(source, 'sale') <> 'commission'").all(refund.id)) {
      const key = line.lineRef || '';
      byLine.set(key, (byLine.get(key) || 0) + Number(line.amountCents || 0));
    }
    for (const [lineRef, amount] of byLine) {
      if (amount > 0) changed += insert.run(`reservation:${refund.reservationId}`, lineRef || null, -amount, refund.refundDate, refund.id, refund.method === 'internal' ? 0 : 1).changes;
    }
  }
  return changed;
}

const booted = new WeakSet();
function boot(db) {
  if (booted.has(db)) return;
  booted.add(db);
  require('../../migrations/steps/baselineSeeds').ensureLineSequencesAndVatPeriod(db);
  backfillAllocations(db, { stayLevel: true });
}

module.exports = {
  backfillStayLevelAllocations: (db) => backfillAllocations(db, { stayLevel: true }),
  storedOverpaymentTtc: (db, id, { autoComplementCents = 0 } = {}) => {
    boot(db);
    return overpayment(overpaymentContext(db, id, { autoComplementCents })).cents / 100;
  },
};
