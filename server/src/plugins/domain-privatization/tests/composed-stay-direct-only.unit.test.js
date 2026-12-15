// specs/reservations/multi-property-stays.md rule 4 (amended 2026-12-09, loop Dec r2 round 2 privatization-c2) — a composed fiche is a direct stay: the SERVER refuses a save whose
// channel is not the own-channel default (reservation create + update, devis create + update, devis conversion) with 400 COMPOSED_STAY_DIRECT_ONLY; « direct » is accepted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { refreshDirectChannels } = require('../../../domains/catalogue/utils/platformNameFormat');

  const { db } = fx;
  const MESSAGE = 'Un séjour de plusieurs logements se réserve en direct.';
  const CHANNELS = [
    ['reversed', 'CanalRev', 1, 0, 0],
    ['remitted', 'CanalPlat', 1, 1, 0],
    ['owner', 'CanalOwner', 0, 0, 0],
    ['own-reversed (counts as direct)', 'CanalPropre', 1, 0, 1],
  ];
  test.before(() => {
    fx.install();
    db.prepare("INSERT OR IGNORE INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit) VALUES ('CanalRev', 1, 0, 0), ('CanalPlat', 1, 1, 0), ('CanalOwner', 0, 0, 0), ('CanalPropre', 1, 0, 1)").run();
    db.prepare("UPDATE platforms SET countsAsDirect = 1 WHERE name = 'CanalPropre'").run();
    refreshDirectChannels(db);
  });
  let offset = 0;
  const range = () => { offset += 4; return { startDate: fx.inDays(300 + offset), endDate: fx.inDays(302 + offset) }; };
  const user = { email: 'admin@example.test' };
  const createReservation = (extra) => {
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ ...range(), ...extra }), user, query: {} }, res);
    return res;
  };

  for (const [label, name] of CHANNELS) {
    test(`rule 4 — a composed reservation on ${label} is refused with COMPOSED_STAY_DIRECT_ONLY, nothing stored`, () => {
      const before = db.prepare('SELECT COUNT(*) n FROM reservations').get().n;
      const res = createReservation({ platform: name });
      assert.equal(res.statusCode, 400, JSON.stringify(res.body));
      assert.equal(res.body.code, 'COMPOSED_STAY_DIRECT_ONLY');
      assert.equal(res.body.error, MESSAGE);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM reservations').get().n, before);
    });
    test(`rule 4 — a composed devis on ${label} is refused`, () => {
      const result = devisModel.create(fx.body({ kind: 'devis', ...range(), platform: name }));
      assert.equal(result.status, 400, JSON.stringify(result));
      assert.equal(result.code, 'COMPOSED_STAY_DIRECT_ONLY');
    });
  }

  test('rule 4 — « direct » (and no platform at all) is accepted, reservation and devis', () => {
    assert.equal(createReservation({ platform: 'direct' }).statusCode, 200);
    assert.equal(createReservation({ platform: undefined }).statusCode, 200);
    assert.equal(devisModel.create(fx.body({ kind: 'devis', ...range(), platform: 'direct' })).status, 201);
  });

  test('rule 4 — moving a stored composed reservation to a platform is refused, with or without the composition in the body', async () => {
    const created = createReservation({});
    const id = created.body.id;
    const body = { ...fx.body({ startDate: created.body.startDate, endDate: created.body.endDate }), id };
    const { stayComposition, ...bare } = body;
    for (const sent of [{ ...body, platform: 'CanalRev' }, { ...bare, propertyId: 1, platform: 'CanalRev' }]) {
      const res = fx.fakeRes();
      await reservationsController.update({ params: { id: String(id) }, body: sent, user, query: {} }, res);
      assert.equal(res.statusCode, 400, JSON.stringify(res.body));
      assert.equal(res.body.code, 'COMPOSED_STAY_DIRECT_ONLY');
    }
    assert.equal(db.prepare('SELECT platform FROM reservations WHERE id = ?').get(id).platform, 'direct');
  });

  test('rule 4 — a composed devis moved to a platform is refused on update', () => {
    const made = devisModel.create(fx.body({ kind: 'devis', ...range() }));
    assert.equal(made.status, 201, JSON.stringify(made));
    const row = devisModel.findById(made.data.id);
    const moved = devisModel.update(made.data.id, fx.body({ kind: 'devis', startDate: row.startDate, endDate: row.endDate, platform: 'CanalPlat' }));
    assert.equal(moved.status, 400, JSON.stringify(moved));
    assert.equal(moved.code, 'COMPOSED_STAY_DIRECT_ONLY');
  });

  test('rule 4 — a composed devis stored on a platform before the rule is not converted', () => {
    const made = devisModel.create(fx.body({ kind: 'devis', ...range() }));
    db.prepare("UPDATE reservations SET platform = 'CanalPlat' WHERE id = ?").run(made.data.id);
    const refused = devisModel.convertToReservation(made.data.id);
    assert.equal(refused.status, 400, JSON.stringify(refused));
    assert.equal(refused.code, 'COMPOSED_STAY_DIRECT_ONLY');
    db.prepare("UPDATE reservations SET platform = 'direct' WHERE id = ?").run(made.data.id);
    assert.equal(devisModel.convertToReservation(made.data.id).ok, true);
  });
}
