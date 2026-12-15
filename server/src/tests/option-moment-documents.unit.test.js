// specs/options/option-day-evening-prices.md rule 10 — the grouped detail « 3 × 12,00 € · 1 × 18,00 € », built by the server, is printed in the same words
// under the option line of the devis PDF (French and English).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const { priceDetailText } = require('../shared/priceDetailText');
const { generateDevisPdf } = require('../domains/devis/utils/devisPdf');
const { formatCurrency } = require('../domains/pricing/utils/devisHelpers');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const DETAIL = [{ label: 'a', count: 3, unitPrice: 12 }, { label: 'b', count: 1, unitPrice: 18 }];

test('rule 10 — the detail reads « count × unit price » for each price, joined by « · »', () => {
  assert.equal(priceDetailText(DETAIL, formatCurrency), '3 × 12,00 € · 1 × 18,00 €');
  assert.equal(priceDetailText([{ count: 2, unitPrice: 12.5 }]), '2 × 12,50 €', 'the shared French formatter by default');
});

test('rule 10 — no detail, an empty one or a part without a count says nothing', () => {
  for (const none of [undefined, null, [], 'x', [{ count: 0, unitPrice: 5 }]]) assert.equal(priceDetailText(none, formatCurrency), '');
});

const START = addDaysToIsoDate(todayIso(), 120);
const END = addDaysToIsoDate(START, 2);
const SETTINGS = { companyName: 'Domaine', vatRate: 10, quoteValidityDays: 30 };
const devisOf = (overrides = {}) => ({
  kind: 'devis', devisStatus: 'sent', devisNumber: '2026-12-002', createdAt: todayIso(), validUntil: addDaysToIsoDate(todayIso(), 30),
  startDate: START, endDate: END, checkInTime: '16:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, platform: 'direct',
  totalPrice: 200, customPrice: null, discountPercent: 0, finalPrice: 254,
  touristTaxTotal: 0, depositAmount: 0, depositDueDate: null, balanceAmount: 254, balanceDueDate: addDaysToIsoDate(START, -10),
  cautionAmount: 0, property: { id: 1, name: 'Gite' }, client: { firstName: 'Jo', lastName: 'Ng' },
  options: [{ optionId: 77, title: 'Planche', quantity: 4, billedUnits: 4, totalPrice: 54, offered: 0 }],
  resources: [],
  nights: [{ date: START, price: 100, seasonLabel: 'Standard', pricingMode: 'night' }, { date: addDaysToIsoDate(START, 1), price: 100, seasonLabel: 'Standard', pricingMode: 'night' }],
  ...overrides,
});

async function rowsOf(overrides, quote) {
  const summary = [];
  await generateDevisPdf(devisOf({ ...overrides, __trace: (e) => summary.push(e) }), SETTINGS, quote);
  return summary[0].rows.map((row) => row.desc);
}

test('rule 10 — the devis PDF prints the quote\'s grouped detail after the option, in French and in English', async () => {
  const quote = { finalPrice: 254, optionLines: [{ optionId: 77, priceDetail: DETAIL }] };
  for (const pdfLanguage of ['fr', 'en']) {
    const descs = await rowsOf({ pdfLanguage }, quote);
    assert.ok(descs.some((desc) => desc.includes('Planche') && desc.endsWith('3 × 12,00 € · 1 × 18,00 €')), `${pdfLanguage}: ${descs.join(' | ')}`);
  }
});

test('rule 10 — an option charged at one price prints no detail', async () => {
  const descs = await rowsOf({}, { finalPrice: 254, optionLines: [{ optionId: 77 }] });
  assert.ok(descs.some((desc) => desc.includes('Planche')));
  assert.ok(!descs.some((desc) => desc.includes(' × ')));
});
