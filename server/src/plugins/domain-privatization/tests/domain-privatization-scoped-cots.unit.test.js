// specs/reservations/domain-privatization.md rule 30 (loop r5 pass 2) — the « Lit bébé » stock a composed stay is judged on is the global stock plus the
// scoped stock of every occupied property of the composition, not the lead property's alone.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const devisModel = require('../../../domains/devis/models/devisModel');

  const { db } = fx;
  fx.install();
  const user = { email: 'admin@example.test', role: 'admin' };
  const create = (body) => { const res = fx.fakeRes(); reservationsController.create({ body, user, query: {} }, res); return res; };
  const withBabies = (range, estiva, granja) => fx.body({
    ...range,
    adults: 7,
    children: 1,
    babies: estiva + granja,
    stayComposition: {
      plugin: fx.ID,
      properties: [
        { propertyId: 1, occupied: true, adults: 4, children: 1, babies: estiva },
        { propertyId: 2, occupied: true, adults: 3, children: 0, babies: granja },
      ],
      extraBeds: [],
    },
  });

  test('rule 30 — one cot scoped to each property: two babies placed one per property are accepted, three are refused', () => {
    db.prepare("DELETE FROM resources WHERE lower(name) = 'lit bébé'").run();
    const a = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    const b = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 1), (?, 2)').run(a, b);
    const ok = create(withBabies({ startDate: fx.inDays(800), endDate: fx.inDays(802) }, 1, 1));
    assert.equal(ok.statusCode, 200);
    const refused = create(withBabies({ startDate: fx.inDays(810), endDate: fx.inDays(812) }, 1, 2));
    assert.equal(refused.statusCode, 400);
    assert.match(refused.body.error, /lit/i);
    db.prepare('DELETE FROM resource_properties').run();
  });

  // rule 30 (rule 25's baby beds) — the « Lit bébé » STOCK is the establishment's: a privatization placing more baby beds than the stock is refused (400), on creation and on the update that raises them.
  function globalStock(quantity) {
    db.prepare("DELETE FROM resources WHERE lower(name) = 'lit bébé'").run();
    db.prepare('DELETE FROM resource_properties').run();
    db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', ?, 0, 'per_stay')").run(quantity);
  }

  test('rule 30 — three baby beds placed over a global stock of two are refused, two are accepted', () => {
    globalStock(2);
    const refused = create(withBabies({ startDate: fx.inDays(500), endDate: fx.inDays(502) }, 1, 2));
    assert.equal(refused.statusCode, 400);
    assert.match(refused.body.error, /lit/i);
    assert.equal(create(withBabies({ startDate: fx.inDays(510), endDate: fx.inDays(512) }, 1, 1)).statusCode, 200);
  });

  test('rule 30 — raising the baby beds of a saved privatization past the global stock is refused on update', async () => {
    globalStock(2);
    const range = { startDate: fx.inDays(520), endDate: fx.inDays(522) };
    const created = create(withBabies(range, 1, 1));
    assert.equal(created.statusCode, 200);
    const res = fx.fakeRes();
    await reservationsController.update({ params: { id: String(created.body.id) }, body: { ...withBabies(range, 1, 2), id: created.body.id }, user, query: {} }, res);
    assert.equal(res.statusCode, 400);
  });

  // rule 30 (loop r5 pass 3) — the « Lit bébé » stock a composed stay takes when a stored row becomes a stay (a devis converted, « Rétablir » of a copy set aside) is judged over every occupied property of its
  // stored composition, as the fiche save does.
  function scopedCots() {
    db.prepare("DELETE FROM resources WHERE lower(name) = 'lit bébé'").run();
    db.prepare('DELETE FROM resource_properties').run();
    const a = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    const b = db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 1, 0, 'per_stay')").run().lastInsertRowid;
    db.prepare('INSERT INTO resource_properties (resourceId, propertyId) VALUES (?, 1), (?, 2)').run(a, b);
  }

  test('rule 30 — converting a privatization devis with one cot scoped to each property placed one per property is accepted', () => {
    scopedCots();
    const devis = devisModel.create(withBabies({ startDate: fx.inDays(1000), endDate: fx.inDays(1002) }, 1, 1));
    assert.ok(devis.data, JSON.stringify(devis.error));
    const converted = devisModel.convertToReservation(devis.data.id);
    assert.equal(converted.error, undefined, converted.error);
    db.prepare('DELETE FROM resource_properties').run();
  });

  test('rule 30 — « Rétablir » of a set-aside privatization copy takes the cots of every property of its composition', () => {
    scopedCots();
    const created = create(withBabies({ startDate: fx.inDays(1010), endDate: fx.inDays(1012) }, 1, 1));
    assert.equal(created.statusCode, 200);
    db.prepare("UPDATE reservations SET kind = 'superseded', supersededReason = 'operator' WHERE id = ?").run(created.body.id);
    const restored = fx.fakeRes();
    reservationsController.restoreSuperseded({ params: { id: String(created.body.id) }, body: {}, user, headers: {}, query: {} }, restored);
    assert.equal(restored.statusCode, 200, JSON.stringify(restored.body));
    db.prepare('DELETE FROM resource_properties').run();
  });

  // rule 30 (loop r5 pass 4) — the cot stock is POOLED over the composition: 0 babies on one property and 2 on the other are accepted when two scoped stocks of 1 exist, on the fiche save, the devis conversion and « Rétablir ».
  test('rule 30 — pooled stock: 0 + 2 babies on two scoped stocks of 1 is accepted on create, devis conversion and restore', () => {
    scopedCots();
    assert.equal(create(withBabies({ startDate: fx.inDays(830), endDate: fx.inDays(832) }, 0, 2)).statusCode, 200);
    const devis = devisModel.create(withBabies({ startDate: fx.inDays(840), endDate: fx.inDays(842) }, 0, 2));
    assert.ok(devis.data, JSON.stringify(devis.error));
    const converted = devisModel.convertToReservation(devis.data.id);
    assert.equal(converted.error, undefined, converted.error);
    const created = create(withBabies({ startDate: fx.inDays(850), endDate: fx.inDays(852) }, 0, 2));
    db.prepare("UPDATE reservations SET kind = 'superseded', supersededReason = 'operator' WHERE id = ?").run(created.body.id);
    const restored = fx.fakeRes();
    reservationsController.restoreSuperseded({ params: { id: String(created.body.id) }, body: {}, user, headers: {}, query: {} }, restored);
    assert.equal(restored.statusCode, 200, JSON.stringify(restored.body));
    db.prepare('DELETE FROM resource_properties').run();
  });
}
