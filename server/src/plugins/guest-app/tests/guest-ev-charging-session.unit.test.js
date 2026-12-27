// specs/guest-app/guest-app-ev-charging.md rules 13a-13d — the plug-in session, the staff push, taking a session back for the owner or another guest.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');
const { pushOf, PUSH_CHANNEL } = require('../evSessions');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');

test('rule 13b — « Recharge VE » is its own staff channel', () => {
  registry.reset();
  createContext('guest-app', {}).pushChannel({ key: PUSH_CHANNEL, label: 'Recharge VE' });
  assert.deepEqual(registry.ensure('guest-app').pushChannels.map((c) => c.key), ['ev-charging']);
  registry.reset();
});

test('rule 13a — the session starts when the vehicle leaves « débranché », ends when it returns, a pause is the same session', () => {
  const { house, evSessions, charges, tick } = build();
  assert.equal(evSessions.observe(), null);
  house.vehicle = 'connected';
  evSessions.observe();
  assert.equal(charges.session().startIndex, 12480.3);
  const startedAt = charges.session().startedAt;
  house.vehicle = 'charging';
  tick(30, 5);
  evSessions.observe();
  house.vehicle = 'connected';
  tick(30, 0);
  evSessions.observe();
  assert.equal(charges.session().startedAt, startedAt, 'a pause is not a new session');
  assert.equal(charges.session().startIndex, 12480.3);
  house.vehicle = 'disconnected';
  evSessions.observe();
  assert.equal(charges.session(), null);
});

test('rule 13b — one push at the first « en charge » of a session while a guest pays, naming the guest and the lodging', async () => {
  const { house, evSessions, evCharging, flush, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.vehicle = 'connected';
  evSessions.observe();
  await flush();
  assert.equal(house.pushes.length, 0, 'plugged in, not charging yet');
  house.vehicle = 'charging';
  tick(5, 1);
  evSessions.observe();
  evSessions.observe();
  await flush();
  assert.equal(house.pushes.length, 1);
  assert.equal(house.pushes[0].title, 'Recharge VE démarrée');
  assert.equal(house.pushes[0].body, 'Recharge VE démarrée · facturée à Jean Martin · Le Gîte');
  assert.equal(house.pushes[0].url, '/recharge-ve');
  house.vehicle = 'disconnected';
  evSessions.observe();
  house.vehicle = 'charging';
  tick(5, 1);
  evSessions.observe();
  await flush();
  assert.equal(house.pushes.length, 2, 'each new session pushes again');
  assert.equal(pushOf({ guestName: 'A B', lodgingName: 'C' }).body, 'Recharge VE démarrée · facturée à A B · C');
});

test('rule 13b — no push while the owner’s vehicle is the payer', async () => {
  const { house, evSessions, flush } = build();
  house.vehicle = 'charging';
  evSessions.observe();
  await flush();
  assert.equal(house.pushes.length, 0);
});

test('rule 13c — « Ce n’est pas Jean Martin » moves the session to the owner: the guest keeps what he charged before', () => {
  const { house, evSessions, evCharging, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 10);
  house.vehicle = 'connected';
  evSessions.observe();
  const sessionStart = charges.session().startIndex;
  tick(60, 7.2);
  house.vehicle = 'charging';
  const out = evCharging.setPayer({ reservationId: null, fromSession: true });
  assert.equal(out.ok, true);
  assert.equal(charges.current(), null);
  assert.equal(house.sold.length, 1, 'what he charged before the session stays his');
  assert.equal(house.sold[0].amountCents, 350, '10 kWh × 0,35 €');
  assert.equal(charges.byId(1).endIndex, sessionStart);
});

test('rule 13c — moving the session to another guest: his charge starts at the session’s start index, the first guest keeps the earlier kWh', () => {
  const { house, evSessions, evCharging, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 4);
  const before = house.energy;
  house.vehicle = 'connected';
  evSessions.observe();
  tick(60, 9);
  house.vehicle = 'charging';
  evSessions.observe();
  const out = evCharging.setPayer({ reservationId: 2, fromSession: true });
  assert.equal(out.ok, true);
  assert.equal(out.billed, true);
  assert.equal(house.sold[0].reservationId, 1);
  assert.equal(house.sold[0].amountCents, 140, '4 kWh × 0,35 €');
  assert.equal(charges.current().reservationId, 2);
  assert.equal(charges.current().startIndex, before);
});

test('rule 13d — a session begun before the guest became the payer cannot be moved further back than the switch', () => {
  const { house, evSessions, evCharging, charges, tick } = build();
  house.vehicle = 'connected';
  evSessions.observe();
  const sessionStart = charges.session().startIndex;
  tick(60, 6);
  evCharging.setPayer({ reservationId: 1 });
  const switchIndex = charges.current().startIndex;
  assert.ok(switchIndex > sessionStart);
  tick(60, 3);
  evCharging.setPayer({ reservationId: 2, fromSession: true });
  assert.equal(charges.byId(1).endIndex, switchIndex, 'closed at the switch, not at the session start');
  assert.equal(charges.current().startIndex, switchIndex);
  assert.equal(house.sold.length, 0);
});

test('rule 13c — taking a session back needs a session and a guest payer', () => {
  const { evCharging } = build();
  assert.equal(evCharging.setPayer({ reservationId: 2, fromSession: true }).code, 'EV_NO_SESSION');
});

test('rule 13c — the operator’s view offers the take-back only while a session runs under a guest', () => {
  const { house, evSessions, evCharging } = build();
  assert.equal(evCharging.operatorView(evSessions.view()).session, null);
  evCharging.setPayer({ reservationId: 1 });
  house.vehicle = 'connected';
  evSessions.observe();
  const shown = evCharging.operatorView(evSessions.view()).session;
  assert.equal(shown.movable, true);
  assert.match(shown.sinceLabel, /\d+ h \d{2}/);
});

test('rule 13c — a payer chosen by the operator in mid-charge is not announced afterwards', async () => {
  const { house, evSessions, evCharging, flush } = build();
  house.vehicle = 'charging';
  evSessions.observe();
  evCharging.setPayer({ reservationId: 1 });
  evSessions.observe();
  await flush();
  assert.equal(house.pushes.length, 0);
});

test('edge — a socket that reports no vehicle state has no session and no push', async () => {
  const { house, evSessions, charges, evCharging, flush } = build();
  house.noVehicle = true;
  evCharging.setPayer({ reservationId: 1 });
  evSessions.observe();
  await flush();
  assert.equal(charges.session(), null);
  assert.equal(house.pushes.length, 0);
});
