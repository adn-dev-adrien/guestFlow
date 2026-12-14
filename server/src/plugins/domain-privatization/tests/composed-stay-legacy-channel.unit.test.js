// specs/reservations/multi-property-stays.md rule 4 (amended 2026-12-10, loop Dec r2 round 3 privatization-d1) — a composed devis stored on a named channel (before the server
// refused it) is refused by the CONVERSION with 400 COMPOSED_STAY_DIRECT_ONLY; the payment-link readers (datesTakenRefusal, payRefusal) never read the channel as « dates taken ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const staySeams = require('../../../domains/reservations/utils/staySeams');
  const { datesTakenRefusal } = require('../../../domains/reservations/utils/datesTaken');
  const { applyPaidEffect } = require('../../../domains/payments/utils/paymentPollRunner');
  const publicDevisPaymentLink = require('../../../domains/payments/utils/publicDevisPaymentLink');

  const { db } = fx;
  test.before(() => {
    fx.install();
    db.prepare("INSERT OR IGNORE INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit) VALUES ('CanalLegacy', 1, 0, 0)").run();
  });

  let offset = 420;
  const legacyDevis = () => {
    offset += 5;
    const made = devisModel.create(fx.body({ kind: 'devis', startDate: fx.inDays(offset), endDate: fx.inDays(offset + 2) }));
    assert.equal(made.status, 201, JSON.stringify(made));
    db.prepare("UPDATE reservations SET platform = 'CanalLegacy' WHERE id = ?").run(made.data.id);
    return made.data.id;
  };

  test('rule 4 — a manual conversion refuses a legacy composed devis on a channel; the paid-link path converts it (the money is in)', () => {
    const refusedId = legacyDevis();
    const refused = devisModel.convertToReservation(refusedId, {});
    assert.equal(refused.status, 400, JSON.stringify(refused));
    assert.equal(refused.code, 'COMPOSED_STAY_DIRECT_ONLY');
    const paidId = legacyDevis();
    const paid = devisModel.convertToReservation(paidId, { allowConflict: true });
    assert.ok(!paid.error, JSON.stringify(paid));
    assert.ok(paid.data.reservationId);
  });

  test('rule 4 — a paid link on such a devis converts the stay (justConverted), never « convert-failed »', () => {
    const id = legacyDevis();
    const link = { id: 0, type: 'full', reservationId: id, amountCents: 1000, status: 'paid' };
    const out = applyPaidEffect({ database: db, devisModel, link, checkConflict: () => false });
    assert.notEqual(out.effect, 'convert-failed', JSON.stringify(out));
    assert.equal(out.justConverted, true, JSON.stringify(out));
    assert.ok(out.reservationId);
  });

  test('rule 4 — the same devis is never « dates taken » for the payment-link readers', () => {
    const id = legacyDevis();
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    assert.equal(staySeams.conversionRefusal(row), null);
    assert.equal(datesTakenRefusal(db, id), null);
    assert.equal(publicDevisPaymentLink.payRefusal(row), null);
  });
}
