// specs/payments/quote-full-or-installments.md rules 10-11 — « MODALITÉS DE RÈGLEMENT » of the devis PDF: two numbered choices when three
// installments are offered, Option 1 alone (no heading) otherwise, each payment with its transfer reference, FR and EN. The decision is proven
// on the pure resolver the renderer reads (PDFKit encodes text as glyph indexes); one render per shape proves the layout draws.
const test = require('node:test');
const assert = require('node:assert/strict');
const PDFDocument = require('pdfkit');

const { generateDevisPdf, __test } = require('../domains/devis/utils/devisPdf');
const { labels } = require('../domains/devis/utils/devisPdfLabels');

const { resolvePaymentBlocks } = __test;

const INSTALLMENTS = [
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  { number: 1, label: 'Acompte', amount: 413, dueDate: '2026-12-13', suffix: 'ACOMPTE', reference: '2026-12-004 ACOMPTE' },
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  { number: 2, label: 'Échéance 2', amount: 413, dueDate: '2027-01-12', suffix: 'ECH2', reference: '2026-12-004 ECH2' },
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  { number: 3, label: 'Solde', amount: 414, dueDate: '2027-02-11', suffix: 'SOLDE', reference: '2026-12-004 SOLDE' },
];
// date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
const OFFER = { full: { amount: 1240, dueDate: '2026-12-13', reference: '2026-12-004 INTEGRAL' }, installments: INSTALLMENTS };

const devis = (over = {}) => ({
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  devisNumber: '2026-12-004', startDate: '2027-03-20', endDate: '2027-03-23', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, platform: 'direct', totalPrice: 1240, finalPrice: 1240, touristTaxTotal: 0,
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  depositAmount: 0, depositDueDate: null, balanceAmount: 1240, balanceDueDate: '2026-12-13', pdfLanguage: 'fr', paymentOffer: { ...OFFER },
  property: { id: 1, name: 'Villa A' }, client: { id: 1, firstName: 'Jane', lastName: 'Smith' }, options: [], resources: [],
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  nights: [{ date: '2027-03-20', seasonLabel: 'Standard', pricingMode: 'fixed', price: 100 }],
  ...over,
});

const FR = labels('fr');
const EN = labels('en');

test('installments offered, no acompte: Option 1 — Paiement intégral, then Option 2 — En 3 fois with its three references', () => {
  const blocks = resolvePaymentBlocks(devis(), FR);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].heading, 'Option 1 — Paiement intégral');
  assert.equal(blocks[0].rows.length, 1);
  assert.equal(blocks[0].rows[0].amount, 1240);
  assert.equal(blocks[0].rows[0].reference, '2026-12-004 INTEGRAL');
  assert.equal(blocks[0].rows[0].note, undefined, 'the dates sentence is said once, under the last block');
  assert.equal(blocks[1].heading, 'Option 2 — En 3 fois');
  assert.deepEqual(blocks[1].rows.map((r) => [r.label, r.amount, r.dueDate, r.reference]), [
    // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
    ['Acompte :', 413, '2026-12-13', '2026-12-004 ACOMPTE'],
    // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
    ['2e échéance :', 413, '2027-01-12', '2026-12-004 ECH2'],
    // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
    ['Solde :', 414, '2027-02-11', '2026-12-004 SOLDE'],
  ]);
  assert.deepEqual(blocks[1].notes, [
    'Tant que le paiement intégral ou l\'acompte n\'est pas réglé, vos dates ne sont pas bloquées : elles restent disponibles et d\'autres voyageurs peuvent les réserver.',
    'Pour choisir le paiement en plusieurs fois, réglez simplement l\'acompte avec son libellé, ou dites-le-nous.',
  ]);
});

test('no installments offered: Option 1 alone, no heading, no mention of installments', () => {
  const blocks = resolvePaymentBlocks(devis({ paymentOffer: { ...OFFER, installments: null } }), FR);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].heading, null);
  assert.equal(blocks[0].rows.length, 1);
  assert.equal(blocks[0].rows[0].label, 'Paiement intégral :');
  assert.equal(blocks[0].rows[0].reference, '2026-12-004 INTEGRAL');
  assert.deepEqual(blocks[0].notes, ['Tant que le séjour n\'est pas réglé, vos dates ne sont pas bloquées : elles restent disponibles et d\'autres voyageurs peuvent les réserver.']);
});

test('a devis with a stored acompte keeps its acompte and solde rows, each with its reference, and adds the installments as a plain option', () => {
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  const blocks = resolvePaymentBlocks(devis({ depositAmount: 372, depositDueDate: '2026-12-13', balanceAmount: 868, balanceDueDate: '2027-02-18' }), FR);
  assert.equal(blocks[0].heading, null);
  assert.deepEqual(blocks[0].rows.map((r) => [r.label, r.reference]), [['Acompte :', '2026-12-004 ACOMPTE'], ['Solde :', '2026-12-004 SOLDE']]);
  assert.equal(blocks[1].heading, 'Option — En 3 fois');
});

test('a platform quote carries neither reference nor option: the platform pays', () => {
  const blocks = resolvePaymentBlocks(devis({ platform: 'Airbnb' }), FR);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].rows[0].reference, null);
});

test('the English labels read the same two choices', () => {
  const blocks = resolvePaymentBlocks(devis({ pdfLanguage: 'en' }), EN);
  assert.equal(blocks[0].heading, 'Option 1 — Full payment');
  assert.equal(blocks[1].heading, 'Option 2 — Three instalments');
  assert.deepEqual(blocks[1].rows.map((r) => r.label), ['Deposit:', '2nd instalment:', 'Balance:']);
});

async function drawnTexts(full) {
  const realText = PDFDocument.prototype.text;
  const texts = [];
  PDFDocument.prototype.text = function patched(text, ...rest) { texts.push(String(text)); return realText.call(this, text, ...rest); };
  try {
    const buffer = await generateDevisPdf(full, { companyName: 'Co', companyIban: 'FR7612345678901234567890123', companyBic: 'QNTOFRP1XXX' });
    assert.ok(buffer.length > 1000, 'a PDF came out');
  } finally {
    PDFDocument.prototype.text = realText;
  }
  return texts;
}

test('rendering: the two choices, the references and the bank block are all drawn', async () => {
  const texts = await drawnTexts(devis());
  for (const expected of ['Option 1 — Paiement intégral', 'Option 2 — En 3 fois', 'Libellé du virement : 2026-12-004 INTEGRAL', 'Libellé du virement : 2026-12-004 SOLDE', 'COORDONNÉES BANCAIRES']) {
    assert.ok(texts.some((t) => t.includes(expected)), expected);
  }
});

test('rendering: without installments there is no option heading', async () => {
  const texts = await drawnTexts(devis({ paymentOffer: { ...OFFER, installments: null } }));
  assert.ok(!texts.some((t) => t.includes('Option')));
  assert.ok(texts.some((t) => t.includes('Libellé du virement : 2026-12-004 INTEGRAL')));
});

test('rendering: the English quote draws without error', async () => {
  const texts = await drawnTexts(devis({ pdfLanguage: 'en' }));
  assert.ok(texts.some((t) => t.includes('Option 2 — Three instalments')));
});
