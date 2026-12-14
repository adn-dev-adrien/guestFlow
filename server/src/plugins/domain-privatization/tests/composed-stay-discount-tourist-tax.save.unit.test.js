// specs/reservations/composed-stay-solo-parity.md rule 13 + specs/devis/devis-discount-line.md rule 19 (loop Dec r2 privatization-6 = finance-devis-12) — a saved composed devis with a
// stay discount stores the lowered percentage tourist tax, its saved per-property parts follow, and the quote route answers what the save stores (accommodation honours the stay discount).
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../domains/devis/models/devisModel');
  test.before(() => {
    fx.install();
    fx.db.prepare("UPDATE properties SET touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5").run();
  });
  const cents = (euros) => Math.round(Number(euros) * 100);
  let offset = 0;
  const create = (extra) => {
    offset += 4;
    const start = fx.inDays(100 + offset);
    const end = fx.inDays(102 + offset);
    const result = devisModel.create(fx.body({ kind: 'devis', startDate: start, endDate: end, ...extra }));
    assert.ok(result.data, JSON.stringify(result));
    return devisModel.findById(result.data.id);
  };
  const partsTax = (id) => fx.rowsOf('privatization_properties', id).reduce((sum, row) => sum + cents(row.touristTax), 0);

  const none = () => create({});
  for (const form of [
    { stayDiscountMode: 'percent', stayDiscountValue: 10 },
    { stayDiscountMode: 'percent', stayDiscountValue: 20 },
    { stayDiscountMode: 'amount', stayDiscountValue: 77 },
    { stayDiscountMode: 'amount', stayDiscountValue: 50 },
  ]) {
    test(`rule 13 — a saved devis with ${form.stayDiscountMode} ${form.stayDiscountValue} stores a lower percentage tax, parts and total agree`, () => {
      const full = create(form);
      const plain = none();
      assert.ok(Number(full.touristTaxTotal) > 0);
      assert.ok(Number(full.touristTaxTotal) < Number(plain.touristTaxTotal), `${full.touristTaxTotal} < ${plain.touristTaxTotal}`);
      assert.equal(partsTax(full.id), cents(full.touristTaxTotal), 'the per-property parts add up to the stored tax');
    });
  }

  for (const form of [
    { stayDiscountMode: 'percent', stayDiscountValue: 10 },
    { stayDiscountMode: 'amount', stayDiscountValue: 77 },
  ]) {
    test(`rule 13 — the quote route with ${form.stayDiscountMode} ${form.stayDiscountValue} totals what the save stores (accommodation and tax)`, () => {
      const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
      const layer = router.stack.find((l) => l.route && l.route.path === '/quote');
      offset += 4;
      const dates = { startDate: fx.inDays(100 + offset), endDate: fx.inDays(102 + offset) };
      const asked = new Promise((resolve) => {
        layer.route.stack[0].handle({
          body: {
            ...fx.body({ ...form, ...dates }), kind: 'devis', stayComposition: { properties: fx.FULL.stayComposition.properties, extraBeds: [] },
          },
        }, { status() { return this; }, json: resolve });
      });
      const saved = devisModel.create(fx.body({ kind: 'devis', ...form, ...dates }));
      const full = devisModel.findById(saved.data.id);
      return asked.then((route) => {
        assert.equal(cents(route.touristTaxTotal), cents(full.touristTaxTotal), 'tax');
        assert.equal(cents(route.accommodationTotal), cents(full.finalPrice), 'accommodation');
        assert.equal(cents(route.total), cents(Number(full.finalPrice) + Number(full.touristTaxTotal)), 'total');
      });
    });
  }
}
