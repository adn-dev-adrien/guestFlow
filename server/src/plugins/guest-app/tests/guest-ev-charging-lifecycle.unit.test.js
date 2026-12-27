// specs/guest-app/guest-app-ev-charging.md rules 12-13 — the departure SAS is refused while the stay is the payer, nothing closes on its own, a stay that is gone frees the socket.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');
const { EV_CHARGE_ACTIVE } = require('../evCharging');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const sasCommitHooks = require('../../../domains/reservations/utils/sasCommitHooks');

require('../../../domains/settings/ports/pluginHost').wire({ registry });

test('rule 12 — the departure SAS refuses 409 EV_CHARGE_ACTIVE while the stay is the payer, then goes through once stopped', () => {
  const { evCharging } = build();
  registry.reset();
  const live = registry.isLive;
  registry.isLive = () => true;
  try {
    createContext('guest-app', {}).sasCommit({
      step: 'ev-charge',
      validate: () => ({ ok: true }),
      complementItems: () => [],
      write: () => {},
      validateDeparture: (reservation) => (evCharging.payerOf(reservation.id) ? EV_CHARGE_ACTIVE : null),
    });
    assert.equal(sasCommitHooks.departureRefusal({ id: 1 }), null);
    evCharging.setPayer({ reservationId: 1 });
    const refusal = sasCommitHooks.departureRefusal({ id: 1 });
    assert.equal(refusal.status, 409);
    assert.equal(refusal.body.code, 'EV_CHARGE_ACTIVE');
    assert.equal(sasCommitHooks.departureRefusal({ id: 2 }), null, 'another stay leaves freely');
    evCharging.setPayer({ reservationId: null });
    assert.equal(sasCommitHooks.departureRefusal({ id: 1 }), null);
  } finally { registry.isLive = live; registry.reset(); }
});

test('rule 12 — the SAS step carries the charge in progress: kWh, amount, since when', () => {
  const { evCharging, tick } = build();
  assert.equal(evCharging.payerOf(1), null);
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  const step = evCharging.payerOf(1);
  assert.equal(step.energyLabel, '23,4 kWh');
  assert.equal(step.amountLabel, '8,19 €');
  assert.match(step.sinceLabel, /^depuis /);
  assert.equal(evCharging.payerOf(2), null);
});

test('rule 13 — nothing stops a charge on its own: days go by, the car unplugs, the guest stays the payer', () => {
  const { evCharging, evSessions, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.vehicle = 'charging';
  tick(60, 5);
  evSessions.observe();
  tick(60 * 30, 40);
  house.vehicle = 'disconnected';
  evSessions.observe();
  tick(60 * 24, 0);
  evSessions.observe();
  assert.equal(charges.current().reservationId, 1);
  assert.equal(house.sold.length, 0);
});

test('rule 13 — a stay deleted while it is the payer frees the socket, nothing billed', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 9);
  evCharging.release(2);
  assert.equal(charges.current().reservationId, 1, 'another stay’s deletion changes nothing');
  evCharging.release(1);
  assert.equal(charges.current(), null);
  assert.equal(house.sold.length, 0);
  assert.equal(charges.byId(1).energyDeciKwh, 0);
});

test('rule 2 — the socket’s readings are part of what the house is asked to send', () => {
  const { evCharging } = build();
  assert.deepEqual(evCharging.selection().map((p) => `${p.equipmentId}:${p.alias}`).sort(), ['ev1:energy', 'ev1:energy_forward', 'ev1:power', 'ev1:vehicle']);
});
