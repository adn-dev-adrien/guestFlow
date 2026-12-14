// specs/sas/arrival-sas-rework.md rule 37 — a paid « Régler ma note » link is ONE expected receipt (channel link, its gross amount, date of payment); the arrival
// complement it collected is not expected a second time, and a mid-stay note settled through the link is no receipt of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, addReservation, TODAY, dayAt } = require('./reconciliationFixture');
const { expectedReceipts } = require('../reconciliation/expectedReceipts');
const { buildLedger } = require('../../../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../../../domains/reservations/utils/arrivalPaymentGroup');
const paymentLinks = require('../../../domains/payments/models/paymentLinksModel');

const of = (id) => expectedReceipts({
  db, startDate: dayAt(-22), today: TODAY, buildLedger, parseGroup, listLinks: (stay) => paymentLinks.listForReservation(stay),
}).filter((r) => r.reservationId === id);

test.beforeEach(() => {
  db.prepare('DELETE FROM payment_links WHERE reservationId >= 100').run();
  db.prepare('DELETE FROM reservations WHERE id >= 100').run();
});

const noteLink = (reservationId, cents, carries = ['complement']) => db.prepare(`INSERT INTO payment_links
    (reservationId, type, providerLinkId, url, amountCents, currency, status, createdAt, paidAt, basketJson)
    VALUES (?, 'complement', ?, 'https://pay.example.test', ?, 'EUR', 'paid', ?, ?, ?)`)
  .run(reservationId, `pl_n${reservationId}`, cents, `${dayAt(-2)} 10:00:00`, `${dayAt(-2)}T10:05:00Z`, JSON.stringify({ source: 'guestNote', ref: '3', ...(carries.length ? { carries } : {}) })).lastInsertRowid;

test('rule 37 — the paid link is one receipt for its gross amount; the complement it collected adds none', () => {
  const id = addReservation({
    balanceAmount: 400, finalPrice: 400, balancePaid: 1, balancePaidDate: dayAt(-13), complementAmount: 20, complementPaid: 1, complementPaidDate: dayAt(-2),
    midStaySettledNotes: JSON.stringify([{ id: 1, paidDate: dayAt(-2), paidCash: 0, method: 'card', source: 'guestNote', total: 12, lines: [] }]),
  });
  const link = noteLink(id, 3200);
  const keys = of(id).map((r) => [r.ledgerKey, r.expectedCents, r.channel, r.paidDate]);
  assert.ok(keys.some(([key, cents, channel, paidDate]) => key === `basket-${link}` && cents === 3200 && channel === 'link' && paidDate === dayAt(-2)));
  assert.equal(keys.filter(([key]) => key === 'complement').length, 0, 'the complement is the link\'s, not a receipt of its own');
});

test('rule 37 — a complement collected another day, or by another path, keeps its own receipt', () => {
  const id = addReservation({
    balanceAmount: 400, finalPrice: 400, balancePaid: 1, balancePaidDate: dayAt(-13), complementAmount: 20, complementPaid: 1, complementPaidDate: dayAt(-9),
  });
  noteLink(id, 1200);
  assert.ok(of(id).some((r) => r.ledgerKey === 'complement'));
});

// Review 2026-12-04 — a sales-only note link paid the day the complement was collected at the desk never hides the complement's receipt.
test('rule 37 — a note link that did not carry the complement leaves the complement its own receipt, even the same day', () => {
  const id = addReservation({
    balanceAmount: 400, finalPrice: 400, balancePaid: 1, balancePaidDate: dayAt(-13), complementAmount: 20, complementPaid: 1, complementPaidDate: dayAt(-2),
  });
  noteLink(id, 1200, []);
  assert.ok(of(id).some((r) => r.ledgerKey === 'complement'));
});
