// specs/reservations/domain-privatization.md rule 29 — the paths that bring a privatization to `kind='reservation'` outside the fiche save (a paid
// devis converted with `allowConflict`, « Rétablir » of a copy set aside) judge EVERY property of its stored composition, not only the lead one.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { conflictCheckerFor } = require('../../../domains/payments/utils/paymentEffectDeps');
  const { setAsideAsDuplicate, restoreSuperseded } = reservationsController;

  const { db } = fx;
  fx.install();

  let slot = 0;
  const nextRange = () => { slot += 10; return { startDate: fx.inDays(400 + slot), endDate: fx.inDays(403 + slot) }; };
  const stayOn = (propertyId, range, extra = '') => Number(db.prepare(`INSERT INTO reservations
    (kind, propertyId, clientId, startDate, endDate, adults, platform, reservationNumber ${extra ? ', bookingConflictAt' : ''})
    VALUES ('reservation', ?, 1, ?, ?, 2, 'direct', ? ${extra ? ', ?' : ''})`)
    .run(...[propertyId, range.startDate, range.endDate, `C${Math.random().toString(36).slice(2, 7)}`, ...(extra ? [extra] : [])]).lastInsertRowid);
  const user = { email: 'admin@example.test', role: 'admin' };
  const call = (handler, id) => { const res = fx.fakeRes(); handler({ params: { id: String(id) }, body: {}, user, headers: {}, query: {} }, res); return res; };

  test('rule 29 — a paid privatization devis converted over a stay of a NON-lead property is flagged as a conflict, like a core paid devis', () => {
    const range = nextRange();
    const id = devisModel.create(fx.body(range)).data.id;
    const lead = db.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(id).propertyId;
    const other = lead === 1 ? 2 : 1;
    stayOn(other, range);
    assert.equal(devisModel.convertToReservation(id).code, 'PRIVATIZATION_CONFLICTS');
    const converted = devisModel.convertToReservation(id, { allowConflict: true, paidLinkType: 'deposit' });
    assert.equal(conflictCheckerFor(db)({ reservationId: converted.data.reservationId }), true);
  });

  test('rule 29 — a paid privatization with every property free is not flagged', () => {
    const id = devisModel.create(fx.body(nextRange())).data.id;
    const converted = devisModel.convertToReservation(id, { allowConflict: true, paidLinkType: 'deposit' });
    assert.equal(conflictCheckerFor(db)({ reservationId: converted.data.reservationId }), false);
  });

  test('rule 29 — « Rétablir » of a privatization set aside is refused (409) while a stay holds a non-lead property, and accepted once it is cancelled', () => {
    const range = nextRange();
    const created = fx.fakeRes();
    reservationsController.create({ body: fx.body(range), user, query: {} }, created);
    const id = created.body.id;
    const lead = db.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(id).propertyId;
    const at = new Date().toISOString();
    stayOn(lead, range, at);
    db.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ?').run(at, id);
    assert.equal(call(setAsideAsDuplicate, id).statusCode, 200);
    const third = stayOn(lead === 1 ? 2 : 1, range);
    const refused = call(restoreSuperseded, id);
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.body.code, 'PRIVATIZATION_CONFLICTS');
    assert.equal(db.prepare('SELECT kind FROM reservations WHERE id = ?').get(id).kind, 'superseded');
    db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(third);
    assert.equal(call(restoreSuperseded, id).statusCode, 200);
  });
}
