// specs/guest-app/guest-app-ev-charging.md rules 8, 11 and the edge cases — a charge never stays stuck: closing towards « Votre véhicule » always succeeds, a refused line is
// flagged with its figures kept, the operator reads what to enter by hand, and the close, the sale and the next charge are one unit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');
const { lockedSettingRefusal, EV_SETTING_LOCKED } = require('../evCharging');
const settings = require('../settings');
const { createEstablishmentSubject } = require('../studio/establishmentSubject');

test('rule 11 — « Votre véhicule » with no index at all (no reading) still closes the charge: flag no-index, no line, what to enter by hand', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 5);
  house.noEnergy = true;
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.ok, true);
  assert.equal(out.billed, false);
  assert.equal(out.flag, 'no-index');
  assert.deepEqual(out.notes, ['Aucun relevé du compteur : recharge non facturée, ligne à saisir à la main']);
  assert.equal(charges.current(), null);
  assert.equal(charges.byId(1).flag, 'no-index');
  assert.equal(house.sold.length, 0);
});

test('rule 11 — the socket gone from the catalogue: « Votre véhicule » still closes the charge, a guest is refused', () => {
  const { evCharging, house, charges } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.gone = true;
  assert.equal(evCharging.setPayer({ reservationId: 2 }).code, 'EV_NOT_CONFIGURED');
  assert.equal(charges.current().reservationId, 1, 'a refused guest changes nothing');
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.flag, 'no-index');
  assert.equal(charges.current(), null);
});

test('rule 8 — what the operator reads after a close: the flag’s sentence, and the summary the SAS keeps', () => {
  const { evCharging, house, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  let out = evCharging.setPayer({ reservationId: null });
  assert.deepEqual([out.summary, out.notes], ['Facturé · 23,4 kWh · 8,19 €', []]);

  evCharging.setPayer({ reservationId: 1 });
  tick(30, 0.04);
  out = evCharging.setPayer({ reservationId: null });
  assert.deepEqual([out.summary, out.billed], ['Rien consommé', false]);

  evCharging.setPayer({ reservationId: 1 });
  house.energy = 2;
  out = evCharging.setPayer({ reservationId: null });
  assert.deepEqual(out.notes, ['Compteur incohérent : ligne à saisir à la main']);
});

test('rule 11 — a stale index is said with its hour', () => {
  const { evCharging, house, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 5);
  house.pollAt = new Date(house.clock.getTime() - 20 * 60 * 1000);
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.flag, 'stale-index');
  assert.match(out.notes[0], /^Index relevé à \d+\sh\s\d{2}$/);
});

test('rule 9 — the close, the sale and the next charge are one unit: a failure after the sale leaves the line unsold and the charge open', () => {
  const { evCharging, charges, db, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  const open = charges.open.bind(charges);
  charges.open = () => { throw new Error('crash before the next charge is written'); };
  assert.throws(() => evCharging.setPayer({ reservationId: 2 }), /crash/);
  charges.open = open;
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM read_reservation_custom_options').get().n, 0, 'no line sold');
  assert.equal(charges.current().reservationId, 1, 'the charge is still open');
  assert.equal(charges.current().endedAt, null);
  assert.equal(evCharging.setPayer({ reservationId: 2 }).billed, true, 'the switch can be done again');
});

test('edge — a charge in progress forbids clearing or changing the socket and clearing the price, in the plugin settings and in the Studio', () => {
  const locked = (key, value, stored = 'ev1') => lockedSettingRefusal({
    active: true, key, value, stored,
  });
  assert.equal(locked('evChargerId', ''), EV_SETTING_LOCKED);
  assert.equal(locked('evChargerId', 'ev2'), EV_SETTING_LOCKED);
  assert.equal(locked('evChargerId', 'ev1'), null, 'the same socket again is no change');
  assert.equal(locked('evPricePerKwh', null), EV_SETTING_LOCKED);
  assert.equal(locked('evPricePerKwh', ''), EV_SETTING_LOCKED);
  assert.equal(locked('evPricePerKwh', '0.40'), null, 'a new price is allowed: the running charge keeps its own');
  assert.equal(lockedSettingRefusal({
    active: false, key: 'evChargerId', value: '', stored: 'ev1',
  }), null);

  const guard = (key, value) => lockedSettingRefusal({
    active: true, key, value, stored: key === 'evChargerId' ? 'ev1' : '0.35',
  });
  const declared = settings.declaredWith(guard);
  const validate = (key, value) => declared.find((d) => d.key === key).validate(value, {});
  assert.equal(validate('evChargerId', null), EV_SETTING_LOCKED);
  assert.equal(validate('evPricePerKwh', null), EV_SETTING_LOCKED);
  assert.equal(validate('evPricePerKwh', '0.5'), null);
  assert.equal(validate('appName', 'x'), null);

  const stored = { evChargerId: 'ev1', evPricePerKwh: 0.35 };
  const subject = createEstablishmentSubject({ settingsStore: () => ({ get: (k) => stored[k] ?? null, set() {} }), evChargeActive: () => true });
  const fields = subject.screens.find((s) => s.key === 'recharge').sections[0].fields;
  const check = (key, value) => fields.find((f) => f.key === key).check(value, { stored });
  assert.equal(check('evChargerId', ''), EV_SETTING_LOCKED);
  assert.equal(check('evChargerId', 'ev2'), EV_SETTING_LOCKED);
  assert.equal(check('evPricePerKwh', null), EV_SETTING_LOCKED);
  assert.equal(check('evPricePerKwh', 0.4), null);
});
