// specs/accounting/platform-stay-direct-payment-invoices.md rule 8 — a note paid by a guest-app link (and the complement it carried) names that link, so its invoice follows the link's credit.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

require('../db/bootstrap').wirePorts();
const { paidPaymentsOf } = require('../domains/payments/utils/stayPaymentsRead');
const { refreshReadViews } = require('../db/readViews');
const { localIsoDate } = require('../shared/localDate');

test('rule 8 — the note of an order carries the link that paid it; another note, and a link not paid, do not', () => {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  refreshReadViews(db);
  const now = new Date();
  const today = localIsoDate(now);
  const note = (id, extra) => ({ id, paidDate: today, paidCash: 0, total: 80, lines: [{ label: 'Ménage', qty: 1, unitPrice: 80, amount: 80 }], ...extra });
  const notes = [note(1, { source: 'guestOrder', ref: '4' }), note(2, { source: 'guestOrder', ref: '5' }), note(3, {})];
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte Test')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Test')").run();
  db.prepare("INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, midStaySettledNotes) VALUES (10, 'reservation', 1, 1, ?, ?, 'Abritel', ?)").run(today, today, JSON.stringify(notes));
  const link = (ref, status) => Number(db.prepare(`INSERT INTO payment_links (reservationId, type, provider, providerLinkId, url, amountCents, currency, status, paidAt, basketJson)
    VALUES (10, 'complement', 'qonto', ?, 'u', 8000, 'EUR', ?, ?, ?)`).run(`L${ref}`, status, now.toISOString(), JSON.stringify({ source: 'guestOrder', ref })).lastInsertRowid);
  const paid = link('4', 'paid');
  link('5', 'open');
  assert.deepEqual(paidPaymentsOf(10, db).map((p) => [p.ledgerKey, p.method, p.paymentLinkId]), [['note-1', 'link', paid], ['note-2', 'transfer', null], ['note-3', 'transfer', null]]);

  // « Régler ma note » carried the arrival complement: both are that link's.
  db.prepare("UPDATE reservations SET complementAmount = 20, complementPaid = 1, complementPaidDate = ? WHERE id = 10").run(today);
  assert.equal(paidPaymentsOf(10, db).find((p) => p.ledgerKey === 'complement').paymentLinkId, null);
  db.prepare('UPDATE payment_links SET basketJson = ? WHERE id = ?').run(JSON.stringify({ source: 'guestNote', ref: '4', carries: ['complement'] }), paid);
  assert.equal(paidPaymentsOf(10, db).find((p) => p.ledgerKey === 'complement').paymentLinkId, paid);
});
