// specs/devis/devis-extras-parity-and-price-lock.md §3 rule 19 — « Repasser en devis » carries the fiche's discount
// target and fixed amount: the devis is worth what the reservation was, and its replayed quote says so.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');

const { db } = f;
f.seed();
db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (21, 'Ménage', 'per_stay', 60)").run();
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 21)').run();

function backToDevis(over) {
  const id = f.createStay({ depositDisabled: 1, ...over });
  const row = f.rowOf(id);
  const out = devisModel.convertFromReservation(id);
  assert.ok(out.ok, JSON.stringify(out));
  const devisId = Number(out.data.id);
  return { row, devisId, devis: f.rowOf(devisId), quote: devisModel.recomputeQuote(devisId) };
}

test('a fixed 50 € discount on the nights survives the copy back to a devis', () => {
  const { row, devis, quote } = backToDevis({ discountAmountCents: 5000 });
  assert.equal(row.finalPrice, devis.finalPrice);
  assert.equal(devis.discountAmountCents, 5000);
  assert.equal(devis.discountTarget, 'nights');
  assert.equal(quote.finalPrice, row.finalPrice);
});

test('a 10 % discount on the extras survives the copy back to a devis', () => {
  const { row, devis, quote } = backToDevis({ discountPercent: 10, discountTarget: 'extras', options: [{ optionId: 21, quantity: 1 }], selectedOptions: [{ optionId: 21, quantity: 1 }] });
  assert.equal(devis.discountTarget, 'extras');
  assert.equal(row.finalPrice, 354);
  assert.equal(quote.finalPrice, row.finalPrice, 'replayed devis price = the reservation price');
});

// The document prints rows as sold, the fiche's discount as one line, and TOTAL TTC = the reservation's price.
const { generateDevisPdf } = require('../domains/devis/utils/devisPdf');
const { labels } = require('../domains/devis/utils/devisPdfLabels');
const SETTINGS = { companyName: 'Domaine', vatRate: 10, quoteValidityDays: 30 };

async function printed(over) {
  const { row, devisId, quote } = backToDevis(over);
  const totals = [];
  await generateDevisPdf({ ...devisModel.findById(devisId), __traceTotals: (t) => totals.push(...t) }, SETTINGS, quote);
  return { row, byLabel: Object.fromEntries(totals.map((line) => [line.label, line.amount])) };
}

test('the PDF of a devis copied back from a fixed 50 € discount prints 300 − 50, not 300', async () => {
  const { row, byLabel } = await printed({ discountAmountCents: 5000 });
  assert.equal(byLabel[labels('fr').subtotalTtc] + byLabel['Réduction'], row.finalPrice);
  assert.equal(byLabel[labels('fr').subtotalTtc], 300);
  assert.equal(byLabel['Réduction'], -50);
});

test('the PDF of a devis copied back from a 10 % discount on the extras leaves the nights whole and takes 6 € off', async () => {
  const { byLabel } = await printed({ discountPercent: 10, discountTarget: 'extras', options: [{ optionId: 21, quantity: 1 }], selectedOptions: [{ optionId: 21, quantity: 1 }] });
  assert.equal(byLabel[labels('fr').subtotalTtc], 360);
  assert.equal(byLabel['Réduction'], -6);
});
