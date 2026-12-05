// Shared fixtures for the heating suites (specs/guest-app/guest-app-heating-control.md). Not a test file.
const { CATALOG, GRANJA_BLOCKS, readingsAt, fakeHome } = require('./homeFixtures');

const heatingEntry = (id, name) => ({
  id, name: `Thermostat voyageur ${name}`, zonePath: 'Étage', type: 'sensor', guestSwitchable: false, guestHeatable: true, goneAt: null,
  readings: ['guestMode', 'guestSetpoint', 'target', 'heating', 'preheated', 'cut', 'ownerMode'].map((alias) => ({ alias, category: 'text', unit: null })),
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

/** The ordinary readings plus the heatings' and the rooms': Nord pre-heated and on, Sud untouched. */
function heatingReadingsAt(now, over = {}) {
  const measuredAt = new Date(now.getTime() - 60 * 1000).toISOString();
  const r = (equipmentId, alias, value) => ({ equipmentId, alias, value, unit: null, measuredAt });
  const values = {
    'th-nord': { preheated: true, heating: true, target: 20, ownerMode: 'auto', cut: '', guestMode: 'comfort', guestSetpoint: 20, ...(over['th-nord'] || {}) },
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

module.exports = { HEATING_CATALOG, HEATING_BLOCKS, heatingReadingsAt, hourlyTemperature, fakeHome };
