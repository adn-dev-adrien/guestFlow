// specs/reservations/composed-stay-solo-parity.md rule 6 — a composed devis (privatization or multi) is never judged against the lead property's beds when it is accepted:
// the fiche stores the SUM of its properties' beds, which only the composer judges (property by property).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { db } = fx;
  fx.install();

  test('rule 6 — a composed devis whose stored beds exceed the lead property\'s converts; a plain devis with the same beds does not', () => {
    const id = devisModel.create(fx.body({ startDate: fx.inDays(300), endDate: fx.inDays(302) })).data.id;
    db.prepare('UPDATE reservations SET singleBeds = 30, doubleBeds = 30 WHERE id = ?').run(id);
    const converted = devisModel.convertToReservation(id);
    assert.equal(converted.ok, true, JSON.stringify(converted));
    assert.notEqual(converted.code, 'BEDS_OVER_CAPACITY');

    const plain = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, children, teens, babies, singleBeds, doubleBeds, babyBeds,
      checkInTime, checkOutTime, platform, devisStatus) VALUES ('devis', 1, 1, ?, ?, 2, 0, 0, 0, 30, 30, 0, '16:00', '10:00', 'direct', 'sent')`)
      .run(fx.inDays(320), fx.inDays(322)).lastInsertRowid);
    assert.equal(devisModel.convertToReservation(plain).code, 'BEDS_OVER_CAPACITY');
  });
}
