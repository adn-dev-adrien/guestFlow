// Shared fixture of the privatization save, conversion and schedule suites (specs/reservations/domain-privatization.md rules 3, 5-8, 10, 17, 20, 25): the
// app's database in memory, two properties with their tariffs, the plugin registered on it, a made-up client.

process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const db = require('../../../database');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const { applyPluginSchema } = require('../../sdk/testing');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const plugin = require('../index');

const ID = 'domain-privatization';
const inDays = (days) => addDaysToIsoDate(todayIso(), days);
const settingValues = {};

function install() {
  db.prepare('UPDATE app_settings SET directDepositEnabled = 1 WHERE id = 1').run();
  db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName, email) VALUES (1, 'Lina', 'Exemple', 'lina@example.test')").run();
  db.prepare(`INSERT OR IGNORE INTO properties (id, name, maxGuests, maxBabies, touristTaxPerDayPerPerson, defaultCheckIn, defaultCheckOut)
    VALUES (1, 'Estiva', 6, 1, 1.5, '16:00', '10:00'), (2, 'Granja', 4, 2, 1, '15:00', '11:00')`).run();
  const range = JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]);
  db.prepare('INSERT OR IGNORE INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (1, 1, 200, ?), (2, 2, 150, ?)').run(range, range);
  applyPluginSchema(db, ID);
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  plugin.register(createContext(ID, { db, settingsModel: () => ({ get: (_plugin, key) => settingValues[key] ?? '', set() {}, raw() {} }) }));
}

const setSetting = (key, value) => { settingValues[key] = String(value); };

// The party the two properties hold exactly: 6 + 4 beds, one baby bed on Estiva.
const FULL = Object.freeze({
  adults: 8, children: 2, babies: 1,
  stayComposition: {
    plugin: ID,
    properties: [
      { propertyId: 1, occupied: true, adults: 5, children: 1, babies: 1 },
      { propertyId: 2, occupied: true, adults: 3, children: 1, babies: 0 },
    ],
    extraBeds: [],
  },
});

const body = (extra = {}) => ({
  clientId: 1, startDate: inDays(90), endDate: inDays(92), platform: 'direct', ...FULL, ...extra,
});

const rowsOf = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE reservationId = ?`).all(Number(id));

function fakeRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

module.exports = {
  db, ID, inDays, FULL, body, rowsOf, install, setSetting, fakeRes, registry, createContext,
};
