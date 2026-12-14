// specs/payments/fiche-payment-coverage.md rule 14 — on a composed stay the same article sold on two properties is two lines: a payment filed on one property's line
// is never read on the other property's line of the LIVE coverage, whatever order the live quote and the stored rows list them in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const rc = require('../../../domains/reservations/controllers/reservationsController');
  const { db } = fx;
  fx.install();
  const call = (fn, req) => new Promise((resolve) => {
    const res = fx.fakeRes();
    const done = Promise.resolve(fn({ query: {}, user: { email: 'admin@example.test' }, ...req }, res));
    done.then(() => resolve(res));
  });

  test('rule 14 — a payment on the Granja line of an article sold on both properties shows on that line only, in the live coverage', async () => {
    const id = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Panier', 'per_stay', 40)").run().lastInsertRowid);
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(id, id);
    const dates = { startDate: fx.inDays(160), endDate: fx.inDays(162) };
    const options = [{ optionId: id, quantity: 1, propertyId: 1 }, { optionId: id, quantity: 1, propertyId: 2 }];
    const created = await call(rc.create, { body: fx.body({ ...dates, stayComposition: { ...fx.FULL.stayComposition, mode: 'multi' }, options }) });
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
    const stayId = created.body.id || created.body.data.id;
    const rows = db.prepare('SELECT lineId, propertyId FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId').all(stayId, id);
    assert.equal(rows.length, 2, JSON.stringify(rows));
    const granja = rows.find((r) => r.propertyId === 2);
    // The balance was taken and its share of this article was Granja's line (what the SAS stamps on the line it settles).
    db.prepare('UPDATE reservation_options SET soldeContribTtc = 40 WHERE reservationId = ? AND lineId = ?').run(stayId, granja.lineId);
    db.prepare('UPDATE reservations SET balancePaid = 1, balanceAmount = 40, balancePaidDate = ? WHERE id = ?').run(fx.inDays(0), stayId);
    for (const order of [options, [...options].reverse()]) {
      const live = await call(rc.calculatePrice, { body: { ...fx.body({ ...dates, stayComposition: { ...fx.FULL.stayComposition, mode: 'multi' }, options: order, selectedOptions: order }), reservationId: stayId } });
      assert.equal(live.statusCode, 200, JSON.stringify(live.body));
      const lines = live.body.optionLines.filter((l) => Number(l.optionId) === id);
      const states = Object.fromEntries(lines.map((l) => [l.propertyId, l.coverage && l.coverage.state]));
      assert.deepEqual(states, { 1: 'none', 2: 'paid' }, JSON.stringify(lines.map((l) => [l.propertyId, l.lineRef, l.coverage])));
    }
  });

  test('rule 14 — a live line of a property with no stored row left reads no payment and borrows no other property\'s lineRef', async () => {
    const id = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Corbeille', 'per_stay', 40)").run().lastInsertRowid);
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(id, id);
    const dates = { startDate: fx.inDays(170), endDate: fx.inDays(172) };
    const multi = { ...fx.FULL.stayComposition, mode: 'multi' };
    const created = await call(rc.create, { body: fx.body({ ...dates, stayComposition: multi, options: [{ optionId: id, quantity: 1, propertyId: 2 }] }) });
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
    const stayId = created.body.id || created.body.data.id;
    const rows = db.prepare('SELECT lineId, propertyId FROM reservation_options WHERE reservationId = ? AND optionId = ?').all(stayId, id);
    assert.deepEqual(rows.map((r) => r.propertyId), [2], JSON.stringify(rows));
    db.prepare('UPDATE reservation_options SET soldeContribTtc = 40 WHERE reservationId = ? AND lineId = ?').run(stayId, rows[0].lineId);
    db.prepare('UPDATE reservations SET balancePaid = 1, balanceAmount = 40, balancePaidDate = ? WHERE id = ?').run(fx.inDays(0), stayId);
    const both = [{ optionId: id, quantity: 1, propertyId: 1 }, { optionId: id, quantity: 1, propertyId: 2 }];
    for (const order of [both, [...both].reverse()]) {
      const live = await call(rc.calculatePrice, { body: { ...fx.body({ ...dates, stayComposition: multi, options: order, selectedOptions: order }), reservationId: stayId } });
      assert.equal(live.statusCode, 200, JSON.stringify(live.body));
      const lines = live.body.optionLines.filter((l) => Number(l.optionId) === id);
      const dump = JSON.stringify(lines.map((l) => [l.propertyId, l.lineRef, l.coverage]));
      const byProperty = Object.fromEntries(lines.map((l) => [l.propertyId, l]));
      assert.equal(byProperty[1].lineRef, null, dump);
      assert.equal(byProperty[1].coverage, null, dump);
      assert.equal(byProperty[2].coverage && byProperty[2].coverage.state, 'paid', dump);
      const refs = lines.map((l) => l.lineRef).filter(Boolean);
      assert.equal(new Set(refs).size, refs.length, dump);
    }
  });
}
