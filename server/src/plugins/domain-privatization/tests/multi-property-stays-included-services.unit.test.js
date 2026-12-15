// specs/reservations/multi-property-stays.md rules 15, 17, 28, 29 + tourist-tax-included-services-deduction.md rules 4-5 — an included service (a property default marked « offerte »)
// cannot be dropped by a save, on a « several properties » fiche too: per property. One « Ménage » is shared by Estiva (included in its rate) and Granja (a paid default).

const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../domains/devis/models/devisModel');
  const rc = require('../../../domains/reservations/controllers/reservationsController');
  const { db } = fx;
  fx.install();

  const [ESTIVA, GRANJA] = [1, 2];
  const MENAGE = Number(db.prepare("INSERT INTO options (title, priceType, price, autoOptionType) VALUES ('Ménage', 'per_stay', 80, 'cleaning')").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?), (?, ?)').run(ESTIVA, MENAGE, GRANJA, MENAGE);
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1), (?, ?, 0)').run(ESTIVA, MENAGE, GRANJA, MENAGE);

  const composition = (mode) => ({
    adults: 8, children: 0, babies: 0,
    stayComposition: { plugin: fx.ID, mode, properties: [{ propertyId: ESTIVA, occupied: true, adults: 5 }, { propertyId: GRANJA, occupied: true, adults: 3 }], extraBeds: [] },
  });
  const BOTH = [{ optionId: MENAGE, propertyId: ESTIVA, quantity: 1 }, { optionId: MENAGE, propertyId: GRANJA, quantity: 1 }];
  const linesOf = (id) => db.prepare('SELECT optionId, propertyId, offered, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY propertyId').all(id, MENAGE);
  const call = async (fn, req) => { const res = fx.fakeRes(); await fn({ user: { email: 'a@e.test' }, query: {}, ...req }, res); return res; };

  test('rule 28 — a multi devis: the cleaning of each property is forced by the server (mandatory lines), so dropping it keeps both, the included one still offered', () => {
    const dates = { startDate: fx.inDays(160), endDate: fx.inDays(163) };
    const created = devisModel.create(fx.body({ ...composition('multi'), ...dates, selectedOptions: BOTH }));
    assert.ok(created.ok, JSON.stringify(created));
    const id = created.data.id;
    assert.deepEqual(linesOf(id).map((l) => [l.propertyId, l.offered]), [[ESTIVA, 1], [GRANJA, 0]], 'offered at Estiva by its default, paid at Granja');
    assert.ok(devisModel.update(id, { ...fx.body({ ...composition('multi'), ...dates, selectedOptions: [] }), id }).ok);
    assert.deepEqual(linesOf(id).map((l) => [l.propertyId, l.offered]), [[ESTIVA, 1], [GRANJA, 0]], 'each property keeps its cleaning; Estiva\'s « Comprise » stays offered');
  });

  test('rule 28 — a multi reservation: the same guard, per property', async () => {
    const dates = { startDate: fx.inDays(170), endDate: fx.inDays(173) };
    const created = await call(rc.create, { body: fx.body({ ...composition('multi'), ...dates, options: BOTH }) });
    const id = created.body.id || created.body.data.id;
    assert.equal(linesOf(id).length, 2);
    const updated = await call(rc.update, { params: { id: String(id) }, body: fx.body({ ...composition('multi'), ...dates, options: [] }) });
    assert.equal(updated.statusCode, 200);
    assert.deepEqual(linesOf(id).map((l) => [l.propertyId, l.offered]), [[ESTIVA, 1], [GRANJA, 0]]);
  });

  test('rules 17, 28 — a privatization: the cleaning of each property stays, Estiva\'s « Comprise » still offered (amended 2026-12-07)', () => {
    const dates = { startDate: fx.inDays(180), endDate: fx.inDays(183) };
    const id = devisModel.create(fx.body({ ...composition('privatization'), ...dates, selectedOptions: BOTH })).data.id;
    assert.equal(linesOf(id).length, 2);
    assert.ok(devisModel.update(id, { ...fx.body({ ...composition('privatization'), ...dates, selectedOptions: [] }), id }).ok);
    assert.deepEqual(linesOf(id).map((l) => [l.propertyId, l.offered]), [[ESTIVA, 1], [GRANJA, 0]]);
  });

  test('rule 29 — one article may be sold once per property; the same article twice on one property is still refused', () => {
    const { lineInputRefusal } = require('../../../domains/catalogue/utils/lineInputBounds');
    assert.equal(lineInputRefusal({ options: BOTH }), null);
    assert.equal(lineInputRefusal({ options: [BOTH[0], BOTH[0]] }).code, 'INVALID_LINES');
  });
}
