// specs/reservations/multi-property-stays.md rule 37 (amended 2026-12-09, loop Dec r2 round 2 privatization-c4) — a property whose caution is « à compléter » does not zero the money of a
// composed stay: the fiche reads and « Caution reçue » freezes the sum of the occupied properties' cautions, exactly as a one-property stay freezes its property's amount; only the
// e-mails announce no caution (the rule-37 reading, `composed-stay-caution-pending`).
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const reservationsModel = require('../../../domains/reservations/models/reservationsModel');

  const { db } = fx;
  fx.install();
  db.prepare('UPDATE properties SET defaultCautionAmount = 500 WHERE id = 1').run();
  db.prepare('UPDATE properties SET defaultCautionAmount = 400 WHERE id = 2').run();
  const user = { email: 'admin@example.test' };
  const setPending = (...ids) => {
    db.prepare("UPDATE properties SET pendingFacts = ''").run();
    ids.forEach((id) => db.prepare("UPDATE properties SET pendingFacts = 'caution' WHERE id = ?").run(id));
  };
  let slot = 0;
  const create = (extra) => {
    slot += 10;
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(300 + slot), endDate: fx.inDays(302 + slot), ...extra }), user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body.id;
  };
  const single = (propertyId) => {
    slot += 10;
    const res = fx.fakeRes();
    reservationsController.create({ body: { clientId: 1, propertyId, adults: 2, children: 0, babies: 0, platform: 'direct', startDate: fx.inDays(300 + slot), endDate: fx.inDays(302 + slot) }, user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body.id;
  };
  const frozen = (id) => db.prepare('SELECT cautionAmount, cautionReceived FROM reservations WHERE id = ?').get(id);
  const model = () => reservationsModel.create(db);

  test.afterEach(() => setPending());

  test('rule 37 — a one-property stay with its caution pending freezes the property\'s amount at « Caution reçue » (the reference)', () => {
    setPending(2);
    const id = single(2);
    model().settleCautionMark(id, { received: true });
    assert.deepEqual(frozen(id), { cautionAmount: 400, cautionReceived: 1 });
  });

  for (const [label, pending] of [['a non-lead property', [2]], ['the lead property', [1]], ['both properties', [1, 2]]]) {
    test(`rule 37 — composed, ${label} pending: « Caution reçue » freezes the sum 900, as a one-property stay does`, () => {
      setPending(...pending);
      const id = create({});
      model().settleCautionMark(id, { received: true });
      assert.deepEqual(frozen(id), { cautionAmount: 900, cautionReceived: 1 });
    });
    test(`rule 37 — composed, ${label} pending: the fiche reads the sum 900 before the receipt`, () => {
      setPending(...pending);
      const id = create({});
      assert.equal(Number(model().getByIdWithDetails(id).cautionAmount), 900);
    });
  }
}
