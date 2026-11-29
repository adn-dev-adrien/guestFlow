// specs/reservations/domain-privatization.md rule 17 + rule 17bis (R5-3) — the lead property is only the filing of a privatization: flipping it (the
// « Occupé » switch on the largest property) keeps the locked prices on a devis and on a reservation, and the quote route (the card's preview)
// answers what the save stores, on a lead flip and on moved dates.

const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../models/devisModel');
  const rc = require('../../../controllers/reservationsController');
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
}
