// specs/payments/payment-links-vat.md rules 3 and 6 — the builder reproduces Qonto's rounding in integers, never adds an Ajustement.
const test = require('node:test');
const assert = require('node:assert');
const { buildVatItems, predictedCents, rateToBasis } = require('../domains/payments/utils/paymentLinkItems');

const model = (htCents, ratePercent) => ({ ht: htCents, R: rateToBasis(ratePercent) });

test('the integer model reproduces the six totals measured at Qonto', () => {
  const cases = [
    [[model(10000, 10)], 11000],
    [[model(23295, 10)], 25625],
    [[model(10005, 10)], 11006],
    [[model(23296, 10)], 25626],
    [[model(23295, 10), model(980, 0)], 26605],
    [[model(5833, 20), model(1545, 10)], 8699],
  ];
  for (const [parts, expected] of cases) assert.strictEqual(predictedCents(parts), expected);
});

const predictedOf = (items) => predictedCents(items.map((it) => model(it.amountCents, it.vatRate)));
const nearest = (gross, ratePercent) => Math.round((gross * 10000) / (10000 + rateToBasis(ratePercent)) + 1e-9);

test('the incident basket (70,00 @20 + 17,00 @10) is exact with no Ajustement', () => {
  const { items, expectedTotalCents } = buildVatItems({
    components: [{ title: 'Bain', grossCents: 7000, taxable: true, vatRatePercent: 20 }, { title: 'Planche', grossCents: 1700, taxable: true, vatRatePercent: 10 }],
    vatRatePercent: 0,
  });
  assert.strictEqual(expectedTotalCents, 8700);
  assert.strictEqual(predictedOf(items), 8700);
  assert.ok(items.every((it) => it.title !== 'Ajustement'));
  assert.strictEqual(items.length, 2);
});

// Every result is either exact under the model with HTs within 2 cents of the nearest, or every taxable item at its TTC at 0 %.
function assertSound(components, taxLines = []) {
  const { items, expectedTotalCents } = buildVatItems({ components: [...components, ...taxLines], vatRatePercent: 0 });
  const label = JSON.stringify(components.map((c) => [c.grossCents, c.vatRatePercent]));
  assert.strictEqual(items.length, components.length + taxLines.length, label);
  assert.ok(items.every((it) => it.title !== 'Ajustement'), label);
  taxLines.forEach((t, i) => {
    const it = items[components.length + i];
    assert.deepStrictEqual([it.amountCents, it.vatRate], [t.grossCents, 0], `${label} tax line moved`);
  });
  const taxable = items.slice(0, components.length);
  const exact = predictedOf(items) === expectedTotalCents;
  const asGross = taxable.every((it, i) => it.vatRate === 0 && it.amountCents === components[i].grossCents);
  assert.ok(exact || asGross, `${label} neither exact nor at 0 %`);
  if (asGross) assert.strictEqual(predictedOf(items), expectedTotalCents, `${label} 0 % fallback sums`);
  else taxable.forEach((it, i) => assert.ok(Math.abs(it.amountCents - nearest(components[i].grossCents, components[i].vatRatePercent)) <= 2, `${label} HT too far`));
  return !asGross;
}

const one = (gross, rate) => ({ title: 'Séjour', grossCents: gross, taxable: true, vatRatePercent: rate });
const taxLine = (cents) => ({ title: 'Taxe de séjour', grossCents: cents, taxable: false });

test('sweep: one taxable item at 10 % and 20 %, with and without a tax line', () => {
  let exactCount = 0;
  let total = 0;
  for (const rate of [10, 20]) {
    for (let gross = 1; gross <= 20000; gross += 1) {
      for (const tax of [[], [taxLine(120)], [taxLine(2160)]]) {
        total += 1;
        if (assertSound([one(gross, rate)], tax)) exactCount += 1;
      }
    }
  }
  // Most totals have an exact HT (about 9 % / 17 % do not): the fallback must stay the exception.
  assert.ok(exactCount / total > 0.8, `exact share ${exactCount / total}`);
});

test('sweep: two taxable items at 20 % + 10 %', () => {
  let exactCount = 0;
  let total = 0;
  for (let a = 1; a <= 3000; a += 37) {
    for (let b = 1; b <= 3000; b += 41) {
      for (const tax of [[], [taxLine(120)]]) {
        total += 1;
        if (assertSound([one(a, 20), one(b, 10)], tax)) exactCount += 1;
      }
    }
  }
  assert.ok(exactCount / total > 0.95, `exact share ${exactCount / total}`);
});

test('a 0 % basket and an empty basket are untouched', () => {
  const r = buildVatItems({ components: [{ title: 'A', grossCents: 500, taxable: false }], vatRatePercent: 20 });
  assert.deepStrictEqual(r.items, [{ title: 'A', amountCents: 500, vatRate: 0, grossCents: 500 }]);
  assert.deepStrictEqual(buildVatItems({ components: [], vatRatePercent: 20 }), { items: [], expectedTotalCents: 0 });
});

const checkBasket = (components) => {
  const { items, expectedTotalCents } = buildVatItems({ components });
  assert.ok(items.every((it) => it.title !== 'Ajustement'));
  if (items.some((it) => it.vatRate !== 0)) {
    assert.strictEqual(predictedOf(items), expectedTotalCents);
    items.forEach((it, i) => {
      if (it.vatRate !== 0) assert.ok(Math.abs(it.amountCents - nearest(components[i].grossCents, it.vatRate)) <= 2);
    });
  } else {
    assert.strictEqual(items.reduce((s, it) => s + it.amountCents, 0), expectedTotalCents);
  }
  return items;
};

test('sweep: three taxable items at one rate (20 %) behave like one: exact or at 0 % TTC', () => {
  for (let a = 100; a <= 1300; a += 7) {
    checkBasket([500, 350, a].map((gross, i) => ({ title: `L${i}`, grossCents: gross, taxable: true, vatRatePercent: 20 })));
  }
});

test('thirty lines at one rate whose total no HT reaches go at 0 % TTC without a combinatorial search', () => {
  // 10,05 € at 20 %: no HT sum reaches it (step 1,2 cents), so the whole basket falls back to 0 %.
  const components = Array.from({ length: 30 }, (_, i) => ({ title: `Boisson ${i}`, grossCents: i === 0 ? 1005 - 29 * 30 : 30, taxable: true, vatRatePercent: 20 }));
  const started = process.hrtime.bigint();
  const items = checkBasket(components);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 200);
  assert.ok(items.every((it) => it.vatRate === 0));
});
