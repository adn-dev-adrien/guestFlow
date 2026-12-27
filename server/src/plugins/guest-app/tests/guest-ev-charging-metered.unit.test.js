// specs/guest-app/guest-app-ev-charging.md rules 5, 13a-13c — a socket that only meters: no `vehicle` reading, an `energy` that is not a
// cumulative counter, the index in `energy_forward`. The real house's garage charger is one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');

/** The house's charger: `energy` stuck at 0 Wh, the counter in `energy_forward`, no plug state. */
function metered() {
  const built = build();
  Object.assign(built.house, { noVehicle: true, energy: 0, unit: 'Wh', forward: 1315820 });
  const tick = (minutes, kwh = 0, watts = built.house.watts) => {
    built.tick(minutes, kwh);
    built.house.energy = 0;
    built.house.watts = watts;
  };
  return { ...built, tick };
}

test('rule 5 — the index is `energy_forward` when the socket has one: the charge bills what the counter moved, not the per-period `energy`', () => {
  const { evCharging, house, tick } = metered();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 7.2, 7200);
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.billed, true);
  assert.equal(out.line.energyKwh, 7.2);
  assert.equal(out.line.amountCents, 252);
  assert.equal(house.sold.length, 1);
});

test('rule 13a — without a plug state the session starts at 500 W, survives a pause under 30 minutes and ends after 30 minutes under it', async () => {
  const { evCharging, evSessions, house, tick, flush } = metered();
  evCharging.setPayer({ reservationId: 1 });
  tick(1, 0, 120);
  assert.equal(evSessions.observe(), null, 'under 500 W nothing charges');

  tick(1, 0, 7200);
  assert.equal(evSessions.observe().startIndex, 1315.82);
  await flush();
  assert.equal(house.pushes.length, 1, 'rule 13b: the staff is told once');

  tick(10, 1.2, 0);
  assert.ok(evSessions.observe().idleSince, 'the pause is noted');
  tick(20, 0, 7200);
  const resumed = evSessions.observe();
  assert.equal(resumed.idleSince, null, 'a pause under 30 minutes is the same session');
  assert.equal(resumed.startIndex, 1315.82);

  tick(5, 0.6, 0);
  evSessions.observe();
  tick(29, 0, 0);
  assert.ok(evSessions.observe(), '29 minutes under: still the session');
  tick(1, 0, 0);
  assert.equal(evSessions.observe(), null, '30 minutes under: over');

  tick(5, 0, 7200);
  evSessions.observe();
  await flush();
  assert.equal(house.pushes.length, 2, 'the next charge tells the staff again');
});

test('rule 13c — a metered session is taken back from its start: the first payer keeps what the counter moved before it', () => {
  const { evCharging, evSessions, charges, tick } = metered();
  evCharging.setPayer({ reservationId: 1 });
  tick(30, 2, 0);
  tick(1, 0, 7200);
  evSessions.observe();
  tick(30, 3.6, 7200);
  const out = evCharging.setPayer({ reservationId: 2, fromSession: true });
  assert.equal(out.line.energyKwh, 2, 'stay 1 keeps the 2 kWh charged before this session');
  assert.equal(charges.current().reservationId, 2);
  assert.equal(charges.current().startIndex, 1317.82);
});

test('the guest reads « En charge » from the power, and « Pas de charge en cours » under it', () => {
  const { evCharging, tick } = metered();
  evCharging.setPayer({ reservationId: 1 });
  tick(1, 0, 7200);
  assert.match(evCharging.guestView({ id: 1 }, 'fr').active.stateLabel, /^En charge · 7,2 kW/);
  tick(1, 0, 0);
  assert.equal(evCharging.guestView({ id: 1 }, 'fr').active.stateLabel, 'Pas de charge en cours');
});
