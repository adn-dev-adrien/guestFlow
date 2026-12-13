// specs/payments/quote-full-or-installments.md §3.4, rules 14-15 — the transfer reference: how it is written and how it is read back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReference, installmentSuffix, referenceNumberOf, normalize, parseReference, KINDS } = require('../utils/transferReference');

test('rule 14 — the reference is « <number> <SUFFIX> »', () => {
  assert.equal(buildReference('2026-12-004', 'INTEGRAL'), '2026-12-004 INTEGRAL');
  assert.equal(buildReference('2026-12-004', 'acompte'), '2026-12-004 ACOMPTE');
  assert.equal(buildReference('', 'INTEGRAL'), '', 'no number, no reference');
  assert.equal(installmentSuffix(1), 'ACOMPTE');
  assert.equal(installmentSuffix(2), 'ECH2');
  assert.equal(installmentSuffix(7), 'ECH7');
});

test('rule 14 — the number is the devis number of a stay born from a devis, the reservation number otherwise', () => {
  assert.equal(referenceNumberOf({ devisNumber: '2026-12-004', reservationNumber: '202612007' }), '2026-12-004');
  assert.equal(referenceNumberOf({ devisNumber: null, reservationNumber: '202612007' }), '202612007');
  assert.equal(referenceNumberOf({}), '');
});

test('rule 15 — case, spaces, hyphens and accents are ignored', () => {
  assert.equal(normalize('2026 12 004 éch 2'), '202612004ECH2');
  for (const text of ['2026-12-004 ECH2', '2026 12 004 ech 2', '2026-12-004-ECH-2', 'VIR M. MARTIN 2026-12-004 éch2 merci', '202612004ech2']) {
    assert.deepEqual(parseReference(text, '2026-12-004'), { kind: KINDS.INSTALLMENT, installment: 2 }, text);
  }
});

test('rule 15 — every suffix is read', () => {
  assert.deepEqual(parseReference('2026-12-004 INTEGRAL', '2026-12-004'), { kind: 'integral', installment: null });
  assert.deepEqual(parseReference('2026-12-004 Acompte', '2026-12-004'), { kind: 'acompte', installment: 1 });
  assert.deepEqual(parseReference('2026-12-004 solde', '2026-12-004'), { kind: 'solde', installment: null });
  assert.deepEqual(parseReference('2026-12-004 ECH3', '2026-12-004'), { kind: 'installment', installment: 3 });
});

test('rule 15 — the number alone is found, with no kind; another number is not', () => {
  assert.deepEqual(parseReference('Vacances Martin 2026-12-004', '2026-12-004'), { kind: null, installment: null });
  assert.equal(parseReference('Vacances Martin', '2026-12-004'), null);
  assert.equal(parseReference('2026-12-0041 INTEGRAL', '2026-12-004'), null, 'a longer number that contains it is another number');
  assert.equal(parseReference('12026-12-004 INTEGRAL', '2026-12-004'), null);
});

test('rule 15 — the reference may sit in any of the texts of a credit, a suffix beating a bare number', () => {
  assert.deepEqual(parseReference(['MARTIN PIERRE', 'solde 2026-12-004', '2026-12-004 ECH2'], '2026-12-004'), { kind: 'installment', installment: 2 });
  assert.deepEqual(parseReference(['', null, '2026 12 004'], '2026-12-004'), { kind: null, installment: null });
  assert.equal(parseReference('anything', ''), null);
});
