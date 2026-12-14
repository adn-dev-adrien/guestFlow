// specs/reservations/multi-property-stays.md rule 17 — the core merges no default of the lead property into a composed fiche: a privatization pre-selects only
// the cleaning and the « Comprise » defaults the composition answers (amended 2026-12-07), a multi fiche keeps each property's defaults strictly per property.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');

  const { db } = fx;
  fx.install();

  const welcome = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Pack bienvenue', 'per_stay', 30)").run().lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(welcome, welcome);
  db.prepare('INSERT OR REPLACE INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, ?, 1)').run(welcome);
  const linesOf = (id) => db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ?').all(id, welcome);

  test('rule 17 — a privatization devis merges no default of its lead property', () => {
    const created = devisModel.create(fx.body({ startDate: fx.inDays(60), endDate: fx.inDays(62) }));
    assert.ok(created.data && created.data.id, JSON.stringify(created));
    assert.equal(linesOf(created.data.id).length, 0, 'the lead\'s « Pack bienvenue » default is not offered to the domain');
  });

  test('rule 17 — a privatization reservation merges none either', () => {
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(70), endDate: fx.inDays(72) }), user: { email: 'admin@example.test' }, query: {} }, res);
    assert.ok(res.body && res.body.id, JSON.stringify(res.body));
    assert.equal(linesOf(res.body.id).length, 0);
  });

  test('rule 17 — a one-property devis still merges its property\'s defaults (the rule is for composed stays only)', () => {
    const created = devisModel.create({
      clientId: 1, propertyId: 1, startDate: fx.inDays(80), endDate: fx.inDays(82), adults: 2, children: 0, babies: 0, platform: 'direct', selectedOptions: [], kind: 'devis',
    });
    assert.ok(created.data && created.data.id, JSON.stringify(created));
    assert.equal(linesOf(created.data.id).length, 1);
  });
}
