// specs/reservations/multi-property-stays.md rule 4 (amended 2026-12-10, loop Dec r2 round 3 privatization-d1) — a composed devis stored on a named channel (before the server
// refused it) is refused by the CONVERSION with 400 COMPOSED_STAY_DIRECT_ONLY; the payment-link readers (datesTakenRefusal, payRefusal) never read the channel as « dates taken ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../models/devisModel');
  const staySeams = require('../../../utils/staySeams');
  const { datesTakenRefusal } = require('../../../utils/datesTaken');
  const publicDevisPaymentLink = require('../../../utils/publicDevisPaymentLink');

  const { db } = fx;
  test.before(() => {
    fx.install();
    db.prepare("INSERT OR IGNORE INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit) VALUES ('CanalLegacy', 1, 0, 0)").run();
  });

  const legacyDevis = () => {
    const made = devisModel.create(fx.body({ kind: 'devis', startDate: fx.inDays(420), endDate: fx.inDays(422) }));
    assert.equal(made.status, 201, JSON.stringify(made));
    db.prepare("UPDATE reservations SET platform = 'CanalLegacy' WHERE id = ?").run(made.data.id);
    return made.data.id;
  };

  test('rule 4 — the conversion refuses a legacy composed devis on a channel, with and without allowConflict', () => {
    const id = legacyDevis();
    for (const options of [{}, { allowConflict: true }]) {
      const refused = devisModel.convertToReservation(id, options);
      assert.equal(refused.status, 400, JSON.stringify(refused));
      assert.equal(refused.code, 'COMPOSED_STAY_DIRECT_ONLY');
    }
  });

  test('rule 4 — the same devis is never « dates taken » for the payment-link readers', () => {
    const id = legacyDevis();
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    assert.equal(staySeams.conversionRefusal(row), null);
    assert.equal(datesTakenRefusal(db, id), null);
    assert.equal(publicDevisPaymentLink.payRefusal(row), null);
  });
}
