// Shared fixtures for the heating suites (specs/guest-app/guest-app-heating-control.md). Not a test file.
const Database = require('better-sqlite3');
const { CATALOG, GRANJA_BLOCKS, readingsAt, fakeHome } = require('./homeFixtures');
const { optionalPlugin } = require('../../sdk/testing');
// gate-access may not be shipped: `realCommandsHome` is then unusable, and the one suite using it requires the plugin.
const { createHomeModel, migrateHeating, HOME_TABLES_SQL } = optionalPlugin(() => require('../../gate-access/homeModel'));
const { arrivalOf } = require('../homeHeating');

const heatingEntry = (id, name) => ({
  id, name: `Thermostat voyageur ${name}`, zonePath: 'Étage', type: 'sensor', guestSwitchable: false, guestHeatable: true, goneAt: null,
  readings: ['guestMode', 'guestSetpoint', 'guestStay', 'target', 'heating', 'preheated', 'cut', 'ownerMode'].map((alias) => ({ alias, category: 'text', unit: null })),
});

const HEATING_CATALOG = Object.freeze([
  ...CATALOG,
  { id: 't-nord', name: 'Sonde Nord', zonePath: 'Étage', type: 'sensor', guestSwitchable: false, goneAt: null, readings: [
    { alias: 'temperature', category: 'temperature', unit: '°C' }, { alias: 'humidity', category: 'humidity', unit: '%' },
  ] },
  { id: 't-sud', name: 'Sonde Sud', zonePath: 'Étage', type: 'sensor', guestSwitchable: false, goneAt: null, readings: [
    { alias: 'temperature', category: 'temperature', unit: '°C' },
  ] },
  heatingEntry('th-nord', 'Nord'),
  heatingEntry('th-sud', 'Sud'),
]);

/** Séjour (no heating), Chambre Nord and Chambre Sud (each with its entrusted heating). */
const HEATING_BLOCKS = Object.freeze(GRANJA_BLOCKS.map((b) => (b.kind === 'rooms'
  ? { ...b, items: [
    { label: 'Séjour', equipmentId: 't-sejour' },
    { label: 'Chambre Marron', equipmentId: 't-nord', heatingId: 'th-nord' },
    { label: 'Chambre Rose', equipmentId: 't-sud', heatingId: 'th-sud' },
  ] }
  : b)));

/** The stay the heating suites run in: it arrives at 16:00 (Paris) on 2026-12-05. */
// date-literal-ok: a fixed stay, the model reads no « today »
const STAY = Object.freeze({ id: 7, kind: 'reservation', propertyId: 1, startDate: '2026-12-05', endDate: '2026-12-08', checkInTime: '16:00', checkOutTime: '10:00' });
const arrivalIso = (stay = STAY) => arrivalOf(stay).toISOString();

/**
 * The ordinary readings plus the heatings' and the rooms': Nord pre-heated and on, its wish stamped with `arrival`
 * (the arrival of the stay the page is read in; none → not stamped), Sud untouched.
 */
function heatingReadingsAt(now, over = {}, arrival = arrivalIso()) {
  const measuredAt = new Date(now.getTime() - 60 * 1000).toISOString();
  const r = (equipmentId, alias, value) => ({ equipmentId, alias, value, unit: null, measuredAt });
  const values = {
    'th-nord': { preheated: true, heating: true, target: 20, ownerMode: 'auto', cut: '', guestMode: 'comfort', guestSetpoint: 20, guestStay: arrival, ...(over['th-nord'] || {}) },
    'th-sud': { preheated: false, heating: false, target: 20, ownerMode: 'auto', cut: '', ...(over['th-sud'] || {}) },
  };
  return [
    ...readingsAt(now),
    r('t-nord', 'temperature', 18.4), r('t-nord', 'humidity', 54), r('t-sud', 'temperature', 19.9),
    ...Object.entries(values).flatMap(([id, aliases]) => Object.entries(aliases).map(([alias, value]) => r(id, alias, value))),
  ];
}

/** Ten hourly means ending the hour before `now`, rising 1 °C from 12. */
const hourlyTemperature = (now, equipmentId = 't-nord') => {
  const end = Math.floor(now.getTime() / 3600000) * 3600000;
  return { equipmentId, alias: 'temperature', buckets: Array.from({ length: 10 }, (_, i) => ({ time: new Date(end - (10 - i) * 3600000).toISOString(), value: 12 + i * 0.5 })), updatedAt: now.toISOString() };
};

/**
 * `fakeHome` whose commands go through the gate-access model itself — the real dedupe, expiry and `confirmedHeating` — so a
 * suite proves the integration, not a replacement. `clock()` is the house's clock; `answer(id)` has the house collect
 * and confirm a command.
 */
function realCommandsHome(options, clock) {
  const db = new Database(':memory:');
  db.exec(HOME_TABLES_SQL);
  migrateHeating(db);
  const model = createHomeModel(db);
  const home = fakeHome(options);
  home.queueCommand = (command) => {
    const queued = model.queueCommand(command, clock());
    if (!queued.deduped) home.state.commands.push(queued);
    return queued;
  };
  home.command = (id) => model.command(id, clock());
  home.confirmedHeating = (ids, stayId) => model.confirmedHeating(ids, stayId);
  home.answer = (id, ok = true) => {
    model.collect(clock());
    model.storeResults([{ id, ok }], clock());
  };
  return home;
}

module.exports = {
  HEATING_CATALOG, HEATING_BLOCKS, STAY, arrivalIso, heatingReadingsAt, hourlyTemperature, fakeHome, realCommandsHome,
};
