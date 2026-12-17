// specs/payments/quote-full-or-installments.md rules 8, 10, 14, 21 (amended 2026-12-17) — the last installment of a plan is « Solde ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { installmentSuffix, parseReference } = require('../../../domains/pricing/utils/transferReference');
const { installmentLabel } = require('../../../domains/pricing/utils/installmentPlan');
const { offerInstallments } = require('../../../domains/pricing/utils/quoteInstallmentOffer');
const { buildProposals } = require('../reconciliation/matcher');
const L = require('../../../domains/devis/utils/devisPdfLabels');

test('suffix and name: first = Acompte, last = Solde, the ones between keep their number (counts 2, 3, 5)', () => {
  for (const count of [2, 3, 5]) {
    const suffixes = Array.from({ length: count }, (_, i) => installmentSuffix(i + 1, count));
    assert.equal(suffixes[0], 'ACOMPTE');
    assert.equal(suffixes[count - 1], 'SOLDE');
    suffixes.slice(1, -1).forEach((s, i) => assert.equal(s, `ECH${i + 2}`));
    const labels = Array.from({ length: count }, (_, i) => installmentLabel(i + 1, count));
    assert.equal(labels[0], 'Acompte');
    assert.equal(labels[count - 1], 'Solde');
    labels.slice(1, -1).forEach((l, i) => assert.equal(l, `Échéance ${i + 2}`));
  }
  assert.equal(installmentLabel(1, 3, { depositBesidePlan: true }), 'Échéance 1');
  assert.equal(installmentLabel(3, 3, { depositBesidePlan: true }), 'Solde');
});

test('a devis offer prints Acompte / Échéance 2 / Solde with ACOMPTE, ECH2, SOLDE references', () => {
// date-literal-ok: pure schedule computation from fixed anchors, nothing compares with today
  const offer = offerInstallments({ enabled: true, direct: true, open: true, startDate: '2027-09-01', validUntil: '2026-12-30', today: '2026-12-17', totalAmount: 900, referenceNumber: '2026-12-004' });
  assert.deepEqual(offer.installments.map((i) => i.label), ['Acompte', 'Échéance 2', 'Solde']);
  assert.deepEqual(offer.installments.map((i) => i.reference), ['2026-12-004 ACOMPTE', '2026-12-004 ECH2', '2026-12-004 SOLDE']);
});

test('PDF labels, FR and EN', () => {
  assert.deepEqual([1, 2, 3].map((n) => L.FR.installmentLabel(n, 3)), ['Acompte :', '2e échéance :', 'Solde :']);
  assert.deepEqual([1, 2, 3].map((n) => L.EN.installmentLabel(n, 3)), ['Deposit:', '2nd instalment:', 'Balance:']);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => L.FR.installmentLabel(n, 5)), ['Acompte :', '2e échéance :', '3e échéance :', '4e échéance :', 'Solde :']);
});

// date-literal-ok: fixed dates of a fixture, nothing compares with today
const reservation = { id: 1, lastName: 'Dupont', reservationNumber: '202612007', devisNumber: '2026-12-004', createdAt: '2026-01-01' };
const plan = (cents = [10000, 10000, 10000]) => cents.map((c, i) => ({
  reservationId: 1, ledgerKey: `installment-${i + 1}`, installmentId: i + 1, installmentCount: cents.length, label: 'x', channel: 'direct', platform: 'direct',
  expectedCents: c, grossCents: c, openCents: c, payoutRecorded: true, paid: false, expectedDate: `2027-0${i + 1}-10`, dueDate: `2027-0${i + 1}-10`, paidDate: null, reservation,
}));
// date-literal-ok: fixed dates fed to a pure matcher, nothing compares with today
const tx = (label, cents = 10000) => ({ id: 't1', amountCents: cents, remainingCents: cents, currency: 'EUR', settledAt: '2027-01-12T08:00:00.000Z', counterpartyName: '', label, reference: '', note: '', operationType: '' });
const keyOf = (receipts, label, cents) => {
  const p = buildProposals({ transactions: [tx(label, cents)], receipts }).byTransaction.t1.proposal;
  return { key: p.allocations[0].ledgerKey, confidence: p.confidence };
};

test('matcher: SOLDE on a stay with a plan is its last installment, certain at the exact amount; ECH3 still is', () => {
  const receipts = plan([10000, 10000, 12500]);
  assert.deepEqual(keyOf(receipts, '2026-12-004 SOLDE', 12500), { key: 'installment-3', confidence: 'sur' });
  assert.deepEqual(keyOf(receipts, '2026 12 004 ECH3', 12500), { key: 'installment-3', confidence: 'sur' });
  assert.equal(keyOf(receipts, '2026-12-004 ECH2', 10000).key, 'installment-2');
});

test('matcher: SOLDE on a stay without a plan keeps its old reading', () => {
  const balance = { ...plan()[0], ledgerKey: 'balance', installmentId: undefined, installmentCount: undefined, expectedCents: 10000, openCents: 10000 };
  assert.equal(keyOf([balance], '2026-12-004 SOLDE').key, 'balance');
  assert.deepEqual(parseReference('2026-12-004 SOLDE', '2026-12-004'), { kind: 'solde', installment: null });
});

test('name from the stay row: an acompte collected before the plan keeps « Acompte » for itself', () => {
  assert.equal(installmentLabel(1, 3, { stay: { depositPaid: 1, depositAmount: 300 } }), 'Échéance 1');
  assert.equal(installmentLabel(1, 3, { stay: { depositPaidCash: 1, depositAmount: 300 } }), 'Échéance 1');
  assert.equal(installmentLabel(1, 3, { stay: { depositPaid: 0, depositAmount: 300 } }), 'Acompte');
  assert.equal(installmentLabel(3, 3, { stay: { depositPaid: 1, depositAmount: 300 } }), 'Solde');
});

test('matcher: a plan made on the fiche (no devis) routes `<reservation number> SOLDE` to its last installment', () => {
  const receipts = plan().map((r) => ({ ...r, reservation: { ...reservation, devisNumber: null } }));
  assert.deepEqual(keyOf(receipts, 'VIR DUPONT 202612007 SOLDE'), { key: 'installment-3', confidence: 'sur' });
  assert.equal(keyOf(receipts, 'VIR DUPONT 202612007 ECH2').key, 'installment-2');
});
