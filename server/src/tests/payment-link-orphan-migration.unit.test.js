// specs/payments/payment-link-lifecycle.md rule 5 — an orphan link (its stay row is missing) is withdrawn (`cancelled` / `orphan`,
// deactivation owed when it has a provider id): the retry list of the poll pass and the boot warning keep reading it.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');

const NOW = new Date('2026-10-30T10:00:00Z');

function link({ reservationId, type = 'full', status = 'open', amountCents = 76280, providerLinkId = 'pl_x', provider = 'qonto', cancelReason = null, paidAt = null }) {
  return Number(db.prepare(`INSERT INTO payment_links (reservationId, type, status, amountCents, providerLinkId, provider, cancelReason, paidAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(reservationId, type, status, amountCents, providerLinkId, provider, cancelReason, paidAt).lastInsertRowid);
}
const row = (id) => db.prepare('SELECT * FROM payment_links WHERE id = ?').get(id);

// An orphan the withdrawn pass of an earlier release left behind: cancelled, owed a deactivation at the provider.
function withdrawnOrphan(reservationId) {
  const id = link({ reservationId, status: 'cancelled', cancelReason: 'orphan' });
  db.prepare('UPDATE payment_links SET remoteCancelPendingAt = ? WHERE id = ?').run(NOW.toISOString(), id);
  return id;
}

test('rule 5 — a withdrawn orphan joins the retry list the first poll pass reads (rule 8)', () => {
  const id = withdrawnOrphan(922299);
  const pending = require('../domains/payments/models/paymentLinksModel').buildModel(db).listRemoteCancelPending();
  assert.ok(pending.some((l) => l.id === id && l.cancelReason === 'orphan'));
  assert.equal(row(id).status, 'cancelled');
});

test('rule 5 — the boot warning still lists the cancelled orphans whose deactivation is owed', () => {
  const id = withdrawnOrphan(922300);
  const owed = require('../domains/payments/models/paymentLinksModel').buildModel(db).listOwedDeactivations({ now: NOW });
  assert.ok(owed.some((l) => l.id === id && l.status === 'cancelled'));
});
