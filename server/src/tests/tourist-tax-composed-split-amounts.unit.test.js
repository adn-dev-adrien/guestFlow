// specs/tourist-tax/tourist-tax-list-readable-columns.md rule 11 (and rule 5, tourist-tax-2) — on a composed stay, « Hébergement HT » and
// « Base taxée HT » of each logement follow the logement's own price; the tax and its refunds keep the tax-share split.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ourStayRow, splitRows } = require('../domains/pricing/utils/touristTaxReport');

// Granja 638 / Estiva 295,08 (percentage logement) / Billard 140, TTC at 10 %; tax shares 12,00 / 9,08 / 9,40.
const PARTS = [
  { propertyId: 1, propertyName: 'Granja', price: 638, share: 12, adults: 4 },
  { propertyId: 2, propertyName: 'Estiva', price: 295.08, share: 9.08, adults: 2 },
  { propertyId: 3, propertyName: 'Billard', price: 140, share: 9.4, adults: 2 },
];
const row = ourStayRow({
  reservationId: 1, propertyId: 1,
  // date-literal-ok: pure split, the date is compared with nothing
  startDate: '2026-03-10', nightsCount: 2, adults: 8, taxAmount: 30.48, refundedTaxAmount: 3,
  stayAmount: 975.52, accommodationAmount: 975.52,
});

test('rule 5 — each logement carries its own accommodation HT, the sum is the stay\'s', () => {
  const rows = splitRows(row, PARTS);
  assert.deepEqual(rows.map((r) => r.stayAmount), [580, 268.25, 127.27]);
  assert.deepEqual(rows.map((r) => r.accommodationAmount), [580, 268.25, 127.27]);
  assert.equal(Math.round(rows.reduce((t, r) => t + r.stayAmount * 100, 0)), 97552);
});

test('rule 5 — the tax and its refund keep the tax-share split, to the cent', () => {
  const rows = splitRows(row, PARTS);
  assert.deepEqual(rows.map((r) => r.taxAmount), [12, 9.08, 9.4]);
  assert.equal(Math.round(rows.reduce((t, r) => t + r.refundedTaxAmount * 100, 0)), 300);
});

test('rule 5 — parts that carry no price keep the tax-share split', () => {
  const rows = splitRows(row, PARTS.map(({ price, ...part }) => part));
  assert.equal(rows[0].stayAmount, Math.round(97552 * (12 / 30.48)) / 100);
});

test('rule 11 — a blocked logement: its price weighs in the split and its part stays out of the rows', () => {
  const stayPrice = 1293.08; // the three occupied parts + the blocked Annexe at 220
  const rows = splitRows({ ...row, stayAmount: 1175.53, accommodationAmount: 1175.53 }, PARTS.map((p) => ({ ...p, stayPrice })));
  assert.deepEqual(rows.map((r) => r.stayAmount), [580, 268.26, 127.27]);
  assert.deepEqual(rows.map((r) => r.accommodationAmount), [580, 268.26, 127.27]);
});
