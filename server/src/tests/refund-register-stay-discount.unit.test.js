// specs/devis/devis-discount-line.md rule 17 (the refund register reads the stay net of its shares) and reservation-refunds rules 17-18 — loop-dec finance-devis-3.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const J = optionalPlugin(() => require('../plugins/accounting-export/tests/journalFixture'));

const { NO_ACOMPTE, S, free, fiche, pay, register, refund, cancel, ficheView } = J;
const cents = (value) => Math.round(Number(value) * 100);
const sum = (lines, key) => lines.reduce((total, line) => total + cents(line[key]), 0);

for (const [mode, value, expected] of [['amount', 300, 'Prestation 280'], ['amount', 700, 'Prestation 120'], ['percent', 100, 'Prestation 0']]) {
  test(`rule 17 — a live ${mode} ${value} discounted stay offers, by line, exactly what it collected (${expected})`, { skip: skipWithout(['accounting-export']) }, () => {
    const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(400, 'Prestation')], stayDiscountMode: mode, stayDiscountValue: value });
    pay(stay.id, S);
    const reg = register(stay.id);
    const collected = cents(ficheView(stay.id).finalPrice) + cents(ficheView(stay.id).touristTaxTotal);
    assert.equal(sum(reg.refundableLines, 'refundableTtc'), collected, 'Σ refundable = collected');
    const prestation = reg.refundableLines.find((line) => line.label === 'Prestation');
    const gross = 400 * (1 - 0);
    const share = mode === 'percent' ? 400 : Math.round((value * 400) / 1000 * 100) / 100;
    assert.equal(prestation ? cents(prestation.refundableTtc) : 0, cents(gross - share));
    if (prestation && cents(prestation.refundableTtc) > 0) {
      const res = refund(stay.id, [{ key: prestation.key, amountTtc: prestation.refundableTtc }]);
      assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    }
  });
}

test('rule 17 — the cancelled register is unchanged by reading the lines net (it already is)', { skip: skipWithout(['accounting-export']) }, async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(400, 'Prestation')], stayDiscountMode: 'amount', stayDiscountValue: 300 });
  pay(stay.id, S);
  await cancel(stay.id);
  const reg = register(stay.id);
  const prestation = reg.refundableLines.find((line) => line.label === 'Prestation');
  assert.equal(cents(prestation.refundableTtc), 28000);
});
