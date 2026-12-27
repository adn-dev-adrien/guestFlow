// A garage socket on an in-memory database: the house's readings, the stays in residence and the stay sale are doubles the tests move by hand.
const Database = require('better-sqlite3');
const { EV_TABLES_SQL } = require('../migrations');
const createEvChargesModel = require('../models/evChargesModel');
const { createEvCharging } = require('../evCharging');
const { createEvSessions } = require('../evSessions');

const STAYS = Object.freeze({
  1: { reservationId: 1, guestName: 'Jean Martin', lodgingName: 'Le Gîte' },
  2: { reservationId: 2, guestName: 'Claire Durand-Lemoine', lodgingName: 'Granja' },
  3: { reservationId: 3, guestName: 'Paul Imhoff', lodgingName: 'L’Estiva' },
});

function build({ price = 0.35, stays = [1, 2] } = {}) {
  const db = new Database(':memory:');
  db.exec(EV_TABLES_SQL);
  db.exec('CREATE TABLE read_reservation_custom_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, lineId INTEGER, description TEXT, fulfilmentRef TEXT)');
  const house = {
    clock: new Date('2026-12-26T18:42:00.000Z'), // date-literal-ok: the injected clock, nothing compares it with today
    energy: 12480.3,
    unit: 'kWh',
    vehicle: 'disconnected',
    watts: 0,
    pollAt: new Date('2026-12-26T18:42:00.000Z'), // date-literal-ok: the injected clock
    gone: false,
    noEnergy: false,
    noVehicle: false,
    forward: null,
    stays,
    price,
    refuseSale: null,
    sold: [],
    pushes: [],
    lineStates: null,
    history: [],
  };
  const iso = () => house.clock.toISOString();
  const homeData = () => ({
    catalog: () => [{ id: 'ev1', type: 'ev_charger', name: 'Prise garage', zonePath: 'Garage', goneAt: house.gone ? iso() : null }],
    readings: (pairs) => pairs.map(({ alias }) => {
      if (alias === 'energy' && !house.noEnergy) return { equipmentId: 'ev1', alias, value: house.energy, unit: house.unit, measuredAt: iso(), receivedAt: iso() };
      if (alias === 'energy_forward' && house.forward !== null) return { equipmentId: 'ev1', alias, value: house.forward, unit: 'Wh', measuredAt: iso(), receivedAt: iso() };
      if (alias === 'vehicle' && !house.noVehicle) return { equipmentId: 'ev1', alias, value: house.vehicle, unit: null, measuredAt: iso(), receivedAt: iso() };
      if (alias === 'power') return { equipmentId: 'ev1', alias, value: house.watts, unit: 'W', measuredAt: iso(), receivedAt: iso() };
      return null;
    }).filter(Boolean),
    channel: () => ({ lastPollAt: house.pollAt ? house.pollAt.toISOString() : null }),
  });
  const charges = createEvChargesModel(db);
  let lineSeq = 100;
  const sellLine = (args) => {
    if (house.refuseSale) return { ok: false, status: 409, code: house.refuseSale, message: 'refused' };
    house.sold.push(args);
    lineSeq += 1;
    db.prepare('INSERT INTO read_reservation_custom_options (reservationId, lineId, description, fulfilmentRef) VALUES (?, ?, ?, ?)').run(args.reservationId, lineSeq, args.label, `ev-charge:${args.chargeId}`);
    if (house.lineStates) house.lineStates.set(lineSeq, 'due');
    return { ok: true };
  };
  const stayLabel = (id) => STAYS[id];
  const evCharging = createEvCharging({
    charges,
    homeData,
    config: () => (house.price === null ? null : { chargerId: 'ev1', priceCents: Math.round(house.price * 100) }),
    residents: () => house.stays.map((id) => STAYS[id]),
    stayLabel,
    sellLine,
    now: () => house.clock,
    lineStates: () => house.lineStates,
    addHistory: (reservationId, entry) => house.history.push({ reservationId, ...entry }),
  });
  const evSessions = createEvSessions({
    charges, socket: () => evCharging.socket(), stayLabel, push: (payload) => house.pushes.push(payload), now: () => house.clock,
  });
  const tick = (minutes = 10, kwh = 0) => {
    house.clock = new Date(house.clock.getTime() + minutes * 60 * 1000);
    house.energy = Math.round((house.energy + kwh) * 10) / 10;
    if (house.forward !== null) house.forward += Math.round(kwh * 1000);
    house.pollAt = house.clock;
  };
  return {
    db, house, charges, evCharging, evSessions, tick, flush: () => new Promise((resolve) => setImmediate(resolve)),
  };
}

module.exports = { build, STAYS };
