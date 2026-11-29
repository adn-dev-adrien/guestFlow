// specs/reservations/domain-privatization.md rule 16ter (R5-1) — the devis PDF of a privatization with « Remise % » prints the discounted rows,
// so rows + tax equal the stored total; the composer's accommodation total (the quote route's `total`) follows it for a « Remise % » on the nights target.

const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../models/devisModel');
  const { generateDevisPdf } = require('../../../utils/devisPdf');
  test.before(() => fx.install());

  async function summaryOf(id) {
    const full = devisModel.findById(id);
    const events = [];
    full.__trace = (e) => events.push(e);
    await generateDevisPdf(full, {}, devisModel.recomputeQuote(id));
    return { full, summary: events.find((e) => e.event === 'summary') };
  }
  const sum = (rows) => Math.round(rows.reduce((s, r) => s + Number(r.amount), 0) * 100) / 100;

  test('rule 16ter: a 10 % discount is printed on every row and the TOTAL equals the stored money', async () => {
    const id = devisModel.create(fx.body({ kind: 'devis', discountPercent: 10 })).data.id;
    const { full, summary } = await summaryOf(id);
    assert.equal(full.finalPrice, 630);
    assert.equal(sum(summary.rows), 630);
    assert.equal(summary.total, Math.round((630 + Number(full.touristTaxTotal)) * 100) / 100);
  });

  test('rule 16ter: without a discount the rows are untouched', async () => {
    const id = devisModel.create(fx.body({ kind: 'devis' })).data.id;
    const { full, summary } = await summaryOf(id);
    assert.equal(sum(summary.rows), full.finalPrice);
  });

  test('rule 16ter: the quote route totals the discounted accommodation, as the save stores it', () => {
    const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
    const layer = router.stack.find((l) => l.route && l.route.path === '/quote');
    const ask = (extra) => new Promise((resolve) => {
      layer.route.stack[0].handle({ body: { ...fx.body(extra), stayComposition: { properties: fx.FULL.stayComposition.properties, extraBeds: [] } } }, {
        status() { return this; }, json: resolve,
      });
    });
    return Promise.all([ask({ discountPercent: 10 }), ask({})]).then(([discounted, plain]) => {
      assert.equal(discounted.accommodationTotal, 630);
      assert.equal(discounted.subtotal, 700);
      assert.equal(plain.accommodationTotal, 700);
      const id = devisModel.create(fx.body({ kind: 'devis', discountPercent: 10 })).data.id;
      const stored = devisModel.findById(id);
      assert.equal(discounted.total, Math.round((stored.finalPrice + Number(stored.touristTaxTotal)) * 100) / 100);
    });
  });
}
