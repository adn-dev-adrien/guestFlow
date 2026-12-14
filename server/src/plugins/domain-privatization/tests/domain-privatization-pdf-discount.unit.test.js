// specs/reservations/domain-privatization.md rule 16ter (R5-1) — the devis PDF of a privatization with « Remise % » prints the discounted rows,
// so rows + tax equal the stored total; the composer's accommodation total (the quote route's `total`) follows it for a « Remise % » on the nights target.

const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { generateDevisPdf } = require('../../../domains/devis/utils/devisPdf');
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

  // Rule 16ter, widened: every discount form of the fiche reads the same on the quote route as in the save.
  const FORMS = {
    'Remise % on the nights': { discountPercent: 10 },
    'Remise EUR on the nights': { discountAmountCents: 5000 },
    'Remise % on everything': { discountPercent: 10, discountTarget: 'all' },
    'Remise EUR on everything': { discountAmountCents: 5000, discountTarget: 'all' },
    'Remise % on the extras': { discountPercent: 10, discountTarget: 'extras' },
  };
  Object.entries(FORMS).forEach(([label, form], index) => {
    test(`rule 16ter: the quote route's accommodation total is the stored price for ${label}`, async () => {
      const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
      const layer = router.stack.find((l) => l.route && l.route.path === '/quote');
      const dates = { startDate: fx.inDays(200 + index * 3), endDate: fx.inDays(202 + index * 3) };
      const composition = { properties: fx.FULL.stayComposition.properties, extraBeds: [] };
      const asked = await new Promise((resolve) => {
        layer.route.stack[0].handle({ body: { ...fx.body({ ...form, ...dates }), kind: 'reservation', stayComposition: composition } }, { status() { return this; }, json: resolve });
      });
      const res = fx.fakeRes();
      await require('../../../domains/reservations/controllers/reservationsController').create({ user: { email: 'a@e.test' }, query: {}, body: fx.body({ ...form, ...dates }) }, res);
      const stored = fx.db.prepare('SELECT finalPrice, touristTaxTotal FROM reservations WHERE id = ?').get(res.body.id || res.body.data.id);
      assert.equal(asked.accommodationTotal, stored.finalPrice);
      assert.equal(asked.total, Math.round((stored.finalPrice + Number(stored.touristTaxTotal)) * 100) / 100);
    });
  });

  // Rule 16ter, devis limit: a devis keeps only a « Remise % » on the nights, so its quote ignores the target and the fixed amount.
  ['Remise % on the extras', 'Remise EUR on the nights'].forEach((label, index) => {
    const form = label.includes('%') ? { discountPercent: 10, discountTarget: 'extras' } : { discountAmountCents: 5000 };
    test(`rule 16ter: a devis quote total is the stored devis price for ${label}`, async () => {
      const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
      const layer = router.stack.find((l) => l.route && l.route.path === '/quote');
      const dates = { startDate: fx.inDays(300 + index * 3), endDate: fx.inDays(302 + index * 3) };
      const composition = { properties: fx.FULL.stayComposition.properties, extraBeds: [] };
      const asked = await new Promise((resolve) => {
        layer.route.stack[0].handle({ body: { ...fx.body({ ...form, ...dates, kind: 'devis' }), kind: 'devis', stayComposition: composition } }, { status() { return this; }, json: resolve });
      });
      const stored = devisModel.findById(devisModel.create(fx.body({ ...form, ...dates, kind: 'devis' })).data.id);
      assert.equal(asked.accommodationTotal, stored.finalPrice);
    });
  });
}
