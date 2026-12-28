// specs/guest-app/guest-app-ev-charging.md rules 6a, 11, 13c-13d — the payer the operator was looking at, the sentence of a change, the take-back's real start.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');

/** Jean pays, then the car is plugged and charges `kwh`. */
function jeanThenPlug(kwh = 9) {
  const ctx = build();
  ctx.evCharging.setPayer({ reservationId: 1 });
  ctx.tick(60, 0);
  ctx.house.vehicle = 'charging';
  ctx.evSessions.observe();
  ctx.tick(60, kwh);
  return ctx;
}

test('rule 6a — another device moved the payer: the change is refused and nothing moves', () => {
  const { evCharging, charges, house } = jeanThenPlug();
  assert.equal(evCharging.setPayer({ reservationId: 2, fromSession: true, expectedPayerId: 1 }).ok, true);
  const out = evCharging.setPayer({ reservationId: null, fromSession: true, expectedPayerId: 1 });
  assert.equal(out.status, 409);
  assert.equal(out.code, 'EV_PAYER_CHANGED');
  assert.equal(charges.current().reservationId, 2);
  assert.equal(house.sold.length, 0);
});

test('rule 6a — the owner is an expected payer too, and a change already done is not refused', () => {
  const { evCharging, charges } = build();
  assert.equal(evCharging.setPayer({ reservationId: 1, expectedPayerId: null }).ok, true);
  assert.equal(evCharging.setPayer({ reservationId: 2, expectedPayerId: null }).code, 'EV_PAYER_CHANGED');
  assert.equal(evCharging.setPayer({ reservationId: 1, expectedPayerId: null }).ok, true);
  assert.equal(charges.current().reservationId, 1);
});

test('rule 11 — from one guest to another, the message names who pays now, and what the previous one was billed', () => {
  const taken = jeanThenPlug();
  const newPayer = taken.evCharging.candidates().find((c) => c.reservationId === 2).guestName;
  assert.equal(taken.evCharging.setPayer({ reservationId: 2, fromSession: true }).message, `La recharge est facturée à ${newPayer}`);
  const kept = jeanThenPlug();
  assert.equal(
    kept.evCharging.setPayer({ reservationId: 2 }).message.replace(/[\u00a0\u202f]/g, ' '),
    `La recharge est facturée à ${newPayer} · Jean Martin : facturé 9,0 kWh · 3,15 €`,
  );
  const stopped = jeanThenPlug();
  const out = stopped.evCharging.setPayer({ reservationId: null });
  assert.equal(out.message, out.summary);
});

test('rule 13d — the take-back is named from its real start: the plug-in, or the current payer’s own start when later', () => {
  const plugged = jeanThenPlug();
  assert.match(plugged.evCharging.operatorView(plugged.evSessions.view()).session.fromLabel, /^Depuis le branchement, \d+\sh\s\d{2}$/);
  const { house, evSessions, evCharging, charges, tick } = build();
  house.vehicle = 'charging';
  evSessions.observe();
  tick(78, 10);
  evCharging.setPayer({ reservationId: 1 });
  tick(30, 3);
  const { session } = evCharging.operatorView(evSessions.view());
  assert.match(session.fromLabel, /^Depuis le début de la facturation de Jean Martin, \d+\sh\s\d{2}$/);
  evCharging.setPayer({ reservationId: 2, fromSession: true });
  assert.equal(charges.current().startedAt, session.since, 'the new charge starts where the label said');
});
