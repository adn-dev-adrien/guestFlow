// specs/guest-app/guest-app-ev-charging.md rules 4, 13, 13b — who keeps the socket and who is told: the payer a stay already is stays the payer whatever its dates, a cancelled
// stay frees the socket with a history entry of the kWh left unbilled, and the operator who just chose a payer is not pushed about the plug-in he answered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');

test('rule 4 — a stay that is already the payer stays the payer and is shown as such after it left the candidates (nothing stops automatically)', () => {
  const { evCharging, house, tick } = build({ stays: [1, 2] });
  evCharging.setPayer({ reservationId: 1 });
  house.stays = [2];
  tick(60 * 24 * 3, 40);
  const view = evCharging.operatorView();
  assert.equal(view.payer.reservationId, 1);
  assert.equal(view.payer.guestName, 'Jean Martin');
  assert.deepEqual(view.candidates.map((c) => c.reservationId), [2]);
  assert.equal(evCharging.guestView({ id: 1, demo: false }, 'fr').active.energyKwh, 40);
  assert.equal(evCharging.setPayer({ reservationId: 1 }).unchanged, true);
});

test('rule 13 — a cancelled stay frees the socket and its fiche says how many kWh were not billed; a deleted one has no fiche to write on', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 12.3);
  evCharging.release(1, { cancelled: true });
  assert.equal(charges.current(), null);
  assert.equal(house.sold.length, 0);
  assert.equal(house.history.length, 1);
  assert.deepEqual([house.history[0].reservationId, house.history[0].field, house.history[0].label], [1, 'extraSale', 'Recharge VE']);
  assert.equal(house.history[0].to, 'Recharge arrêtée à l’annulation · 12,3 kWh non facturés');

  evCharging.setPayer({ reservationId: 2 });
  evCharging.release(2);
  assert.equal(house.history.length, 1, 'deleted: nothing written');
  evCharging.release(2, { cancelled: true });
  assert.equal(house.history.length, 1, 'no charge open: nothing to say');
});

test('rule 13b — a guest chosen while the car is already plugged: the session is marked pushed, even when the detector had not seen it yet', async () => {
  const { evCharging, evSessions, house, charges, flush } = build();
  house.vehicle = 'connected';
  assert.equal(charges.session(), null);
  evCharging.setPayer({ reservationId: 1 });
  assert.ok(charges.session().pushedAt, 'the session row exists and is marked pushed');
  assert.equal(charges.session().startIndex, house.energy);
  house.vehicle = 'charging';
  evSessions.observe();
  await flush();
  assert.deepEqual(house.pushes, [], 'no « Recharge VE démarrée » for the plug-in the operator just answered');
});

test('rule 13b — a session already seen but not pushed is marked too; unplugged, nothing is created', () => {
  const { evCharging, evSessions, house, charges } = build();
  house.vehicle = 'connected';
  evSessions.observe();
  assert.equal(charges.session().pushedAt, null);
  evCharging.setPayer({ reservationId: 1 });
  assert.ok(charges.session().pushedAt);

  const idle = build();
  idle.evCharging.setPayer({ reservationId: 1 });
  assert.equal(idle.charges.session(), null);
});
