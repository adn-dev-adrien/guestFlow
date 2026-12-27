// specs/guest-app/guest-app-ev-charging.md rules 3, 14-18 — what the guest reads: idle, active, stale, past; the tile's module; the demo stay; both languages.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');
const { shownModules, readModules } = require('../modules');

const stay = { id: 1, demo: false };

test('rule 15 — nothing billed to the stay: the price and « demandez-nous », no charge', () => {
  const { evCharging } = build();
  const view = evCharging.guestView(stay, 'fr');
  assert.equal(view.pricePerKwh, 0.35);
  assert.equal(view.priceLabel, '0,35 € le kWh');
  assert.equal(view.activateText, 'Pour recharger votre véhicule, demandez-nous d’activer la prise.');
  assert.equal(view.active, null);
  assert.deepEqual(view.past, []);
});

test('rule 15 — another stay billed: this one still sees the idle page', () => {
  const { evCharging } = build();
  evCharging.setPayer({ reservationId: 2 });
  assert.equal(evCharging.guestView(stay, 'fr').active, null);
});

test('rule 15 — a charge in progress: kWh and amount the server computed from the latest index, the state in words, since when', () => {
  const { evCharging, house, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.vehicle = 'charging';
  house.watts = 7200;
  tick(10, 12.3);
  const { active } = evCharging.guestView(stay, 'fr');
  assert.equal(active.energyKwh, 12.3);
  assert.equal(active.energyLabel, '12,3 kWh');
  assert.equal(active.amount, 4.31);
  assert.equal(active.amountLabel, '4,31 €');
  assert.equal(active.priceLabel, '0,35 € le kWh');
  assert.equal(active.stateLabel, 'En charge · 7,2 kW');
  assert.equal(active.powerKw, 7.2);
  assert.equal(active.stale, false);
  assert.match(active.sinceLabel, /^depuis \d+ h \d{2}$/);
  assert.match(active.readLabel, /^Relevé à \d+ h \d{2}$/);
});

test('rule 15 — the socket’s state in words: plugged in, unplugged', () => {
  const { evCharging, house } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.vehicle = 'connected';
  assert.equal(evCharging.guestView(stay, 'fr').active.stateLabel, 'Branché, en attente');
  house.vehicle = 'disconnected';
  assert.equal(evCharging.guestView(stay, 'fr').active.stateLabel, 'Débranché');
});

test('rule 16 — a house silent for more than 5 min: the figures are marked stale with the last reading’s hour', () => {
  const { evCharging, house, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(10, 3);
  house.clock = new Date(house.clock.getTime() + 8 * 60 * 1000);
  const { active } = evCharging.guestView(stay, 'fr');
  assert.equal(active.stale, true);
  assert.match(active.readLabel, /^Dernier relevé à /);
  assert.equal(active.energyKwh, 3, 'the last index received still counts');
});

test('rule 15 — the finished charges: date, kWh, amount, and the state of the charge’s own line', () => {
  const { evCharging, house, tick } = build();
  house.lineStates = new Map();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  evCharging.setPayer({ reservationId: null });
  const lineId = [...house.lineStates.keys()][0];
  let { past } = evCharging.guestView(stay, 'fr');
  assert.equal(past.length, 1);
  assert.equal(past[0].energyLabel, '23,4 kWh');
  assert.equal(past[0].amountLabel, '8,19 €');
  assert.equal(past[0].state, 'due');
  house.lineStates.set(lineId, 'paid');
  assert.equal(evCharging.guestView(stay, 'fr').past[0].state, 'paid');
  house.lineStates.set(lineId, 'offered');
  assert.equal(evCharging.guestView(stay, 'fr').past[0].state, 'offered');
  house.lineStates.delete(lineId);
  assert.deepEqual(evCharging.guestView(stay, 'fr').past, [], 'a line deleted from the fiche is no longer listed');
  assert.deepEqual(evCharging.guestView({ id: 2, demo: false }, 'fr').past, [], 'only the stay’s own charges');
});

test('rule 15 — another line with the same label does not make the charge paid: the state is the line’s, not a label’s', () => {
  const { evCharging, house, tick } = build();
  house.lineStates = new Map();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  evCharging.setPayer({ reservationId: null });
  const lineId = [...house.lineStates.keys()][0];
  house.lineStates.set(lineId + 1, 'paid');
  assert.equal(evCharging.guestView(stay, 'fr').past[0].state, 'due');
});

test('rule 15 — a detail the core cannot read leaves the charge due, never paid', () => {
  const { evCharging, house, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  evCharging.setPayer({ reservationId: null });
  assert.equal(house.lineStates, null);
  assert.equal(evCharging.guestView(stay, 'fr').past[0].state, 'due');
});

test('rule 17 — English wording, decimal point and euro sign first', () => {
  const { evCharging, house, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.vehicle = 'charging';
  house.watts = 7200;
  tick(10, 12.3);
  const view = evCharging.guestView(stay, 'en');
  assert.equal(view.priceLabel, '€0.35 per kWh');
  assert.equal(view.active.energyLabel, '12.3 kWh');
  assert.equal(view.active.amountLabel, '€4.31');
  assert.equal(view.active.stateLabel, 'Charging · 7.2 kW');
  assert.match(view.active.sinceLabel, /^since \d+:\d{2}$/);
});

test('rule 18 — a demo stay shows the idle page with the price, never a simulated charge', () => {
  const { evCharging } = build();
  evCharging.setPayer({ reservationId: 1 });
  const view = evCharging.guestView({ id: null, demo: true }, 'fr');
  assert.equal(view.priceLabel, '0,35 € le kWh');
  assert.equal(view.active, null);
  assert.equal(evCharging.homeCard({ id: null, demo: true }, 'fr'), null);
});

test('rule 14 — the home card says the charge in progress, only for the stay billed', () => {
  const { evCharging, tick } = build();
  assert.equal(evCharging.homeCard(stay, 'fr'), null);
  evCharging.setPayer({ reservationId: 1 });
  tick(10, 12.3);
  assert.equal(evCharging.homeCard(stay, 'fr').label, 'Recharge en cours · 12,3 kWh · 4,31 €');
  assert.equal(evCharging.homeCard({ id: 2, demo: false }, 'fr'), null);
});

test('rule 1 — the feature is off while the socket or the price is missing', () => {
  const { evCharging, house } = build();
  house.price = null;
  assert.equal(evCharging.guestView(stay, 'fr'), null);
});

test('rule 3 — the tile exists only for a lodging that turned the module on and while the feature is set up, during the stay', () => {
  const facts = { evReady: true };
  const on = (list) => list.map((m) => (m.key === 'evCharging' ? { ...m, on: true } : m));
  const keys = (stored, f, mode = 'stay') => shownModules(stored, f, mode).map((m) => m.key);
  assert.equal(readModules(null).find((m) => m.key === 'evCharging').on, false, 'off by default');
  assert.ok(!keys(null, facts).includes('evCharging'));
  assert.ok(keys(on(readModules(null)), facts).includes('evCharging'));
  assert.ok(!keys(on(readModules(null)), { evReady: false }).includes('evCharging'));
  assert.ok(!keys(on(readModules(null)), facts, 'preArrival').includes('evCharging'));
});
