// Shared fixture of the composed-stay-guest-lifecycle suites (specs/reservations/composed-stay-guest-lifecycle.md): the guest app's order fixtures (the app's database,
// La Granja 1 with 8 places and L'Estiva 2 with 6), the privatization plugin registered on it, and a privatization saved then lived (arrived yesterday, checked in).
// Not a test file.

const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

// The suites that load this fixture guard themselves the same way; the call keeps the fixture honest when it is read on its own.
requirePlugins(['domain-privatization', 'guest-app']);
const {
  db, openOrdering, isoPlus, seedStay, addOption, sell,
} = require('../../guest-app/tests/guestOrderFixtures');
const fx = require('./saveFixture');
const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const plugin = require('../index');

fx.install();
const [LEAD, OTHER] = [1, 2];
const user = { email: 'admin@example.test' };

function registerPlugin() {
  registry.discard(fx.ID);
  registry.configure({ isActive: () => true, allows: () => true });
  plugin.register(createContext(fx.ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
}

// The save refuses a start in the past: the stay is saved ahead, then lived (arrived yesterday) by moving its dates and its stored nights back by six days.
// La Granja (lead) holds 5 adults and a child, L'Estiva 3 adults and a child: a party of 10. `mode: 'multi'` composes a multi stay, none a privatization.
function privatization({ mode = null, options = [] } = {}) {
  registerPlugin();
  const res = fx.fakeRes();
  const composition = {
    plugin: fx.ID, ...(mode ? { mode } : {}), extraBeds: [], properties: [{ propertyId: LEAD, occupied: true, adults: 5, children: 1 }, { propertyId: OTHER, occupied: true, adults: 3, children: 1 }],
  };
  reservationsController.create({
    body: fx.body({
      startDate: isoPlus(5), endDate: isoPlus(8), adults: 8, children: 2, babies: 0, stayComposition: composition, options,
    }),
    user,
    query: {},
  }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  db.prepare("UPDATE reservations SET startDate = date(startDate, '-6 days'), endDate = date(endDate, '-6 days'), checkInDone = 1 WHERE id = ?").run(res.body.id);
  ['reservation_nights', 'privatization_property_nights'].forEach((table) => db.prepare(`UPDATE ${table} SET date = date(date, '-6 days') WHERE reservationId = ?`).run(res.body.id));
  return res.body.id;
}

// The guest app's session resets the registry: the plugin is registered again once it is open.
async function withOrdering(reservationId, fn) {
  const ctx = await openOrdering(reservationId, { propertyId: LEAD });
  registerPlugin();
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

module.exports = {
  db, fx, LEAD, OTHER, isoPlus, seedStay, addOption, sell, privatization, withOrdering, registerPlugin,
};
