// specs/payments/quote-full-or-installments.md rules 18-20 — the words of a devis confirmed by a payment, and the home subject « Virement à rattacher à un devis » (to do, with its reason, « Confirmer » only when the amount names a choice), every word written by the server.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const { CORE_SUMMARIES } = require('../domains/dashboard/utils/dashboardAttention');
const { transfersCard } = require('../domains/devis/utils/devisPaymentsHome');
const { confirmedWords, operatorNotice } = require('../domains/devis/utils/devisPaymentConfirmation');
const { reasonText } = require('../domains/devis/utils/quoteTransferMatching');
const eventsModel = require('../domains/devis/models/devisPaymentEventsModel');

const { db } = f;
f.seed();
// date-literal-ok: the stay dates of a stub devis row, compared with nothing
const devisRow = (n) => Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, devisNumber, devisStatus) VALUES ('devis', 1, 1, '2030-07-01', '2030-07-04', 2, ?, 'sent')`).run(n).lastInsertRowid);
test.beforeEach(() => { db.prepare('DELETE FROM devis_payment_events').run(); });

test('rule 20 — the words: devis number, guest, how it was confirmed', () => {
  assert.equal(confirmedWords({ devisNumber: '2026-12-004', clientName: 'Martin', choice: 'installments' }).sentence, 'Devis 2026-12-004 — Martin — confirmé par l’acompte (paiement en plusieurs fois)');
  assert.equal(confirmedWords({ devisNumber: '2026-12-004', clientName: 'Martin', choice: 'full' }).sentence, 'Devis 2026-12-004 — Martin — confirmé par le paiement intégral');
  const notice = operatorNotice({ devisNumber: '2026-12-004', clientName: 'Martin', choice: 'full', reservationId: 812, amountCents: 123400 });
  assert.equal(notice.channel, 'stay-payments');
  assert.equal(notice.url, '/reservations/812');
  assert.match(notice.title, /Paiement total reçu/);
});

test('rules 18-19 — « Virement à rattacher à un devis »: the reason in words, « Confirmer » only when the amount names a choice and nothing blocks', () => {
  const open = devisRow('2026-12-005');
  eventsModel.upsertTransfer({ devisId: open, creditId: 'tx-1', choice: 'installments', amountCents: 30000, reason: 'name-only', detail: { devisNumber: '2026-12-005', clientName: 'Jean Dupont', confirmable: true, counterparty: 'M. DUPONT' } });
  eventsModel.upsertTransfer({ devisId: open, creditId: 'tx-2', choice: null, amountCents: 12345, reason: 'amount', detail: { devisNumber: '2026-12-005', clientName: 'Jean Dupont', confirmable: false } });
  eventsModel.upsertTransfer({ devisId: open, creditId: 'tx-2', choice: null, amountCents: 12345, reason: 'amount', detail: { devisNumber: '2026-12-005', clientName: 'Jean Dupont', confirmable: false } });
  const rows = transfersCard(db);
  assert.equal(rows.length, 2, 'one row per (credit, devis)');
  const named = rows.find((r) => r.creditId === 'tx-1');
  assert.deepEqual([named.canConfirm, named.choice, named.canOpenDevis], [true, 'installments', true]);
  assert.equal(named.reason, reasonText('name-only'));
  assert.match(named.amountLabel, /300/);
  assert.equal(rows.find((r) => r.creditId === 'tx-2').canConfirm, false, 'another amount: nothing to confirm');
  const summary = CORE_SUMMARIES['devis-transfer-to-link']({ alerts: rows });
  assert.deepEqual([summary.severity, summary.count], ['todo', 2]);
});

test('rules 18-19 — a row leaves the home when its credit is reconciled or its devis converted; a deleted devis keeps the row without the buttons', () => {
  const open = devisRow('2026-12-006');
  eventsModel.upsertTransfer({ devisId: open, creditId: 'tx-9', choice: 'full', amountCents: 50000, reason: 'dates-taken', detail: { devisNumber: '2026-12-006', confirmable: true } });
  assert.equal(eventsModel.resolveTransfersOfCredit('tx-9'), 1);
  assert.equal(transfersCard(db).length, 0);
  eventsModel.upsertTransfer({ devisId: 99999, creditId: 'tx-8', choice: 'full', amountCents: 50000, reason: 'deleted', detail: { devisNumber: '2026-12-099', confirmable: true } });
  const [gone] = transfersCard(db);
  assert.deepEqual([gone.canConfirm, gone.canOpenDevis], [false, false]);
});

test('« Devis confirmés » is no longer a home subject: the booking is announced once, in « Nouvelles réservations »', () => {
  assert.equal(CORE_SUMMARIES['devis-confirmed'], undefined);
  assert.deepEqual(require('../domains/dashboard/routes/dashboard').coreAttentionSources({ user: {} }).filter((s) => s.key.startsWith('devis-')).map((s) => s.key), ['devis-transfer-to-link']);
});
