// specs/planning/dashboard-on-site-list-and-phone-scroll.md rule 4 — a privatization over several properties is one stay on site, « Domaine entier ».
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, NO_ACOMPTE, WITH_ACOMPTE, fiche } = require('../../../tests/moneyLedgerFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const plugin = require('../index');
  const { buildController } = require('../../../domains/calendar/controllers/planningController');
  const ID = 'domain-privatization';

  test('a privatization is listed once on the home, named « Domaine entier »', () => {
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
    const stay = fiche(NO_ACOMPTE, 'direct', { adults: 6 });
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(stay.id);
    const insert = db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies) VALUES (?, ?, 1, ?, 0, 0)');
    insert.run(stay.id, NO_ACOMPTE, 4);
    insert.run(stay.id, WITH_ACOMPTE, 2);
    const day = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(stay.id).startDate;

    let body;
    buildController({ detailOf: () => null, today: () => day, dayEventsOfPlugins: () => [] })
      .today({ user: { roles: ['admin'] }, query: {} }, { json: (b) => { body = b; } });
    const { stays } = body.daySummary.find((entry) => entry.key === 'guests');
    assert.deepEqual(stays.filter((s) => s.reservationId === stay.id).map((s) => [s.propertyName, s.guests]), [['Domaine entier', 6]]);
  });
}
