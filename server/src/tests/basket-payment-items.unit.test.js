// specs/resources/per-person-equipment.md rule 29 — a sale link may list its basket's lines (`items`) so the payer reads them on the provider's page: one provider item per line, each at
// its own VAT rate, the total unchanged. A basket whose lines do not add up to the amount is refused before any provider call; without `items` the link is what it always was.
process.env.DB_PATH = ':memory:';
process.env.GUESTFLOW_ENCRYPTION_KEY = process.env.GUESTFLOW_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');
const test = require('node:test');
const assert = require('node:assert/strict');

const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');
const { ensureSaleLink } = require('../domains/payments/utils/paymentRequestService');

const created = [];
const provider = {
  id: 'qonto',
  createLink: async (args) => { created.push(args); return { id: `rem-${created.length}`, url: `https://pay.example.test/${created.length}`, status: 'open' }; },
  cancelLink: async () => {},
};
const mint = (sale) => ensureSaleLink({ paymentLinksModel, provider, origin: 'basket' }, { source: 'outsideSession', validityMinutes: 15, ...sale });

test('rule 29 — items: one provider item per line, in order, at its own VAT rate; their total is the amount and nothing else is added', async () => {
  const items = [
    { title: 'Bain nordique · lundi 16 novembre', quantity: 1, totalCents: 9000, vatRatePercent: 20 },
    { title: 'Personne supplémentaire', quantity: 2, totalCents: 1600, vatRatePercent: 10 },
    { title: 'Planche apéro', quantity: 1, totalCents: 1200, vatRatePercent: 10 },
  ];
  await mint({ ref: 'a1', title: 'Bain nordique', amountCents: 11800, items });
  const args = created.at(-1);
  assert.equal(args.amountCents, 11800);
  assert.equal(args.expectedTotalCents, 11800);
  assert.deepEqual(args.items.filter((i) => i.title !== 'Ajustement').map((i) => [i.title, i.vatRate]), [
    ['Bain nordique · lundi 16 novembre', 20], ['Personne supplémentaire × 2', 10], ['Planche apéro', 10],
  ]);
  const { rateToBasis, lineTotalCents } = require('../domains/payments/utils/paymentLinkItems');
  const sum = args.items.reduce((total, item) => total + lineTotalCents(item.amountCents, rateToBasis(item.vatRate)), 0);
  assert.equal(sum, 11800, 'the items rebuild the exact total, an adjustment line absorbing any cent of rounding');
});

test('rule 29 — items whose total is not the amount, an empty list, or a malformed line are refused with nothing asked of the provider', async () => {
  const before = created.length;
  const line = { title: 'x', quantity: 1, totalCents: 500, vatRatePercent: 20 };
  for (const items of [[line], [], [{ ...line, quantity: 0 }], [{ ...line, totalCents: 0 }], [{ ...line, title: '' }], [{ ...line, vatRatePercent: 'x' }], 'x']) {
    await assert.rejects(mint({ ref: 'a2', title: 'x', amountCents: 1000, items }), (e) => e.httpStatus === 400 && ['SALE_ITEMS_INVALID', 'BASKET_REQUIRED'].includes(e.error));
  }
  assert.equal(created.length, before);
});

test('rule 29 — without items the link keeps its single title and amount', async () => {
  await mint({ ref: 'a3', title: 'Bon cadeau', amountCents: 5000 });
  assert.deepEqual(created.at(-1), { title: 'Bon cadeau', amountCents: 5000 });
});
