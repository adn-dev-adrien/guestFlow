// specs/payments/quote-full-or-installments.md rule 15 — a devis number is read only with its separators, and on the tokenised text:
// neighbouring digit blocks never glue onto it. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseReference, KINDS } = require('../domains/payments/utils/transferReference');

const DEVIS = '2026-12-004';

test('rule 15 — the compact digit form never names a devis number (it is a reservation number of the same month)', () => {
  for (const text of ['202612004 SOLDE', '202612004 ECH2', '202612004', 'VIR 202612004 ACOMPTE', '2026-12004 ECH2', '202612-004 ECH2']) {
    assert.equal(parseReference(text, DEVIS), null, text);
  }
});

test('rule 15 — a reservation number keeps its compact match', () => {
  assert.deepEqual(parseReference('202612004 SOLDE', '202612004'), { kind: KINDS.SOLDE, installment: null });
  assert.deepEqual(parseReference('2026 12 004 ech 2', '202612004'), { kind: KINDS.INSTALLMENT, installment: 2 });
});

test('rule 15 — any separators, one or more, split the blocks of a devis number', () => {
  for (const text of ['2026 12 004 ech 2', '2026-12-004 ECH2', '2026.12.004 éch2', '2026/12/004-ECH-2', '2026_12_004 Ech 2', '2026  12 -004 ech2']) {
    assert.deepEqual(parseReference(text, DEVIS), { kind: KINDS.INSTALLMENT, installment: 2 }, text);
  }
  assert.deepEqual(parseReference('2026-12-004 ACOMPTE', DEVIS), { kind: KINDS.ACOMPTE, installment: 1 });
});

test('rule 15 — neighbouring digits do not glue onto the number or its suffix', () => {
  assert.deepEqual(parseReference('VIR 12 2026-12-004 ACOMPTE', DEVIS), { kind: KINDS.ACOMPTE, installment: 1 });
  assert.deepEqual(parseReference('2026-12-004 450,00', DEVIS), { kind: null, installment: null });
  assert.deepEqual(parseReference('2026-12-004 ECH2 1500EUR', DEVIS), { kind: KINDS.INSTALLMENT, installment: 2 });
  assert.equal(parseReference('2026-12-0041 ECH2', DEVIS), null);
  assert.equal(parseReference('12026-12-004 ECH2', DEVIS), null);
});
