// specs/pricing/pricing-components.md rule 129 (loop 2 finance-devis-b6) — a composed stay with « Remise % » on the extras or on everything keeps its price when the
// fiche is saved untouched after the solde was paid (1250 → 1260 on the auditor's stay): the paid line keeps the share of the discount it carried.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const { controller, respond, mark, ADMIN } = require('../../../tests/ledgerFixture');
  const { todayIso } = require('../../../shared/localDate');
  test.before(() => { fx.install(); });
  const line = (amount, description, offered = false) => ({ customKey: description, description, amount, offered, inComplement: 0 });
  const priceOf = (id) => fx.db.prepare('SELECT finalPrice, touristTaxTotal FROM reservations WHERE id = ?').get(id);
  let offset = 0;
  for (const target of ['all', 'extras']) {
    test(`rule 129 — composed stay, « Remise 10 % » on ${target}, an offered line: pay the solde, save untouched, same price`, async () => {
      offset += 7;
      const body = fx.body({
        startDate: fx.inDays(120 + offset), endDate: fx.inDays(122 + offset), discountPercent: 10, discountTarget: target,
        customOptions: [line(100, 'Prestation'), line(50, 'Offerte', true)], depositDisabled: 1,
        forceMinNights: true, forceChangeover: true, forceMaxNights: true,
      });
      const created = respond();
      controller.create({ body, user: ADMIN }, created);
      assert.equal(created.statusCode, 200, JSON.stringify(created.body));
      const id = Number(created.body.id);
      const before = priceOf(id);
      assert.equal(mark(id, { balancePaid: true, balancePaidDate: todayIso() }).statusCode, 200);
      const saved = respond();
      await controller.update({ params: { id }, body: { ...body, forceOverpayment: true }, user: ADMIN }, saved);
      assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));
      assert.deepEqual(priceOf(id), before);
    });
  }
}
