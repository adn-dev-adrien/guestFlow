// specs/reservations/domain-privatization.md rule 17 + rule 17bis (R5-3) — the lead property is only the filing of a privatization: flipping it (the
// « Occupé » switch on the largest property) keeps the locked prices on a devis and on a reservation, and the quote route (the card's preview)
// answers what the save stores, on a lead flip and on moved dates.

const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../domains/devis/models/devisModel');
  const rc = require('../../../domains/reservations/controllers/reservationsController');
  const { db } = fx;
  test.before(() => fx.install());

  const party = (properties) => ({ adults: 4, children: 0, babies: 0, stayComposition: { plugin: fx.ID, properties, extraBeds: [] } });
  // Estiva (6 beds) leads when it is occupied; with Estiva blocked only, Granja leads.
  const ESTIVA_LEADS = party([{ propertyId: 1, occupied: true, adults: 4 }, { propertyId: 2, occupied: false }]);
  const GRANJA_LEADS = party([{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: true, adults: 4 }]);
  const row = (id) => db.prepare('SELECT propertyId, finalPrice FROM reservations WHERE id = ?').get(id);
  const call = async (fn, req) => { const res = fx.fakeRes(); await fn({ user: { email: 'a@e.test' }, query: {}, ...req }, res); return res; };
  const doubled = async (fn) => {
    db.prepare('UPDATE pricing_rules SET pricePerNight = pricePerNight * 2').run();
    try { await fn(); } finally { db.prepare('UPDATE pricing_rules SET pricePerNight = pricePerNight / 2').run(); }
  };
  const quoteRoute = (body) => new Promise((resolve) => {
    const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
    router.stack.find((l) => l.route && l.route.path === '/quote').route.stack[0].handle({ body }, { status() { return this; }, json: resolve });
  });

  test('rule 17bis: a devis keeps its price when the lead flips after a tariff rise', async () => {
    const dates = { startDate: fx.inDays(100), endDate: fx.inDays(102) };
    const id = devisModel.create(fx.body({ kind: 'devis', ...ESTIVA_LEADS, ...dates })).data.id;
    const before = row(id);
    await doubled(() => {
      const flip = devisModel.update(id, { ...fx.body({ ...GRANJA_LEADS, ...dates }), id });
      assert.ok(flip.ok);
      assert.notEqual(row(id).propertyId, before.propertyId);
      assert.equal(row(id).finalPrice, before.finalPrice);
    });
  });

  test('rule 17bis: a reservation keeps its price when the lead flips after a tariff rise', async () => {
    const dates = { startDate: fx.inDays(110), endDate: fx.inDays(112) };
    const created = await call(rc.create, { body: fx.body({ ...ESTIVA_LEADS, ...dates }) });
    const id = created.body.id || created.body.data.id;
    const before = row(id);
    await doubled(async () => {
      const flip = await call(rc.update, { params: { id: String(id) }, body: fx.body({ ...GRANJA_LEADS, ...dates }) });
      assert.equal(flip.statusCode, 200);
      assert.notEqual(row(id).propertyId, before.propertyId);
      assert.equal(row(id).finalPrice, before.finalPrice);
    });
  });

  test('rule 17bis: the quote route equals the save on a lead flip and on a reservation extended by a night', async () => {
    const dates = { startDate: fx.inDays(120), endDate: fx.inDays(122) };
    const created = await call(rc.create, { body: fx.body({ ...ESTIVA_LEADS, ...dates }) });
    const id = created.body.id || created.body.data.id;
    await doubled(async () => {
      const flipBody = fx.body({ ...GRANJA_LEADS, ...dates });
      const preview = await quoteRoute({ ...flipBody, bookingId: id, kind: 'reservation' });
      const flip = await call(rc.update, { params: { id: String(id) }, body: flipBody });
      assert.equal(flip.statusCode, 200);
      assert.equal(preview.accommodationTotal, row(id).finalPrice);

      const longer = fx.body({ ...GRANJA_LEADS, startDate: dates.startDate, endDate: fx.inDays(123) });
      const previewLonger = await quoteRoute({ ...longer, bookingId: id, kind: 'reservation' });
      const saved = await call(rc.update, { params: { id: String(id) }, body: longer });
      assert.equal(saved.statusCode, 200);
      assert.equal(previewLonger.accommodationTotal, row(id).finalPrice);
    });
  });

  test('rule 17bis: an article only the former lead offers survives a lead flip at its sold price', async () => {
    const only = db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Panier Estiva', 'per_stay', 40)").run().lastInsertRowid;
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(only);
    const dates = { startDate: fx.inDays(130), endDate: fx.inDays(132) };
    const options = [{ optionId: only, quantity: 1 }];
    const created = await call(rc.create, { body: fx.body({ ...ESTIVA_LEADS, ...dates, options }) });
    const id = created.body.id || created.body.data.id;
    const lines = () => db.prepare('SELECT optionId, totalPrice FROM reservation_options WHERE reservationId = ?').all(id);
    assert.deepEqual(lines().map((l) => [l.optionId, l.totalPrice]), [[only, 40]]);
    db.prepare('UPDATE options SET price = price * 2').run();
    try {
      const flip = await call(rc.update, { params: { id: String(id) }, body: fx.body({ ...GRANJA_LEADS, ...dates, options }) });
      assert.equal(flip.statusCode, 200);
      assert.deepEqual(lines().map((l) => [l.optionId, l.totalPrice]), [[only, 40]]);
    } finally { db.prepare('UPDATE options SET price = price / 2').run(); }
  });

  test('rule 17bis: the fiche preview (calculatePrice) of a stored privatization keeps the stored price when asked with the new lead', async () => {
    const dates = { startDate: fx.inDays(140), endDate: fx.inDays(142) };
    const created = await call(rc.create, { body: fx.body({ ...ESTIVA_LEADS, ...dates }) });
    const id = created.body.id || created.body.data.id;
    const stored = row(id).finalPrice;
    await doubled(async () => {
      const preview = await call(rc.calculatePrice, { body: { ...fx.body({ ...GRANJA_LEADS, ...dates }), reservationId: id, propertyId: 2 } });
      assert.equal(preview.body.error, undefined, JSON.stringify(preview.body));
      assert.equal(preview.body.finalPrice, stored);
    });
  });

  test('rule 17bis: a devis keeps an article only the former lead offers when the lead flips', () => {
    const only = db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Panier devis Estiva', 'per_stay', 40)").run().lastInsertRowid;
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(only);
    const dates = { startDate: fx.inDays(150), endDate: fx.inDays(152), validUntil: fx.inDays(30) };
    const selectedOptions = [{ optionId: only, quantity: 1 }];
    const id = devisModel.create(fx.body({ kind: 'devis', ...ESTIVA_LEADS, ...dates, selectedOptions })).data.id;
    const lines = () => (devisModel.findById(id).options || []).map((o) => [o.title, o.totalPrice]);
    const before = devisModel.findById(id).finalPrice;
    assert.deepEqual(lines(), [['Panier devis Estiva', 40]]);
    db.prepare('UPDATE options SET price = price * 2').run();
    try {
      const flip = devisModel.update(id, { ...fx.body({ kind: 'devis', ...GRANJA_LEADS, ...dates, selectedOptions }), id });
      assert.ok(flip.ok, JSON.stringify(flip));
      assert.deepEqual(lines(), [['Panier devis Estiva', 40]]);
      assert.equal(devisModel.findById(id).finalPrice, before);
    } finally { db.prepare('UPDATE options SET price = price / 2').run(); }
  });
}
