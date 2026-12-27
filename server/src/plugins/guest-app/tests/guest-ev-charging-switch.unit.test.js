// specs/guest-app/guest-app-ev-charging.md rules 4-11 — who the socket bills: the stays offered, one payer at a time, a charge closed into one line.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');

test('rule 4 — the stays offered are the ones in residence, by guest and lodging', () => {
  const { evCharging, house } = build({ stays: [1, 2] });
  assert.deepEqual(evCharging.candidates().map((c) => `${c.guestName} · ${c.lodgingName}`), ['Jean Martin · Le Gîte', 'Claire Durand-Lemoine · Granja']);
  house.stays = [];
  assert.deepEqual(evCharging.candidates(), []);
});

test('rule 5 — billing a guest opens a charge at the socket’s index with the price frozen', () => {
  const { evCharging, charges, house } = build();
  assert.equal(evCharging.setPayer({ reservationId: 1, by: 7 }).ok, true);
  const charge = charges.current();
  assert.equal(charge.reservationId, 1);
  assert.equal(charge.startIndex, 12480.3);
  assert.equal(charge.priceCentsPerKwh, 35);
  assert.equal(charge.startedBy, '7');
  house.price = 0.4;
  assert.equal(charges.current().priceCentsPerKwh, 35, 'a later price never touches a charge already started');
});

test('rule 6 — another payer closes the charge and opens the next at the same index: no kWh lost or billed twice', () => {
  const { evCharging, charges, house, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  const out = evCharging.setPayer({ reservationId: 2 });
  assert.equal(out.billed, true);
  assert.equal(out.line.amountCents, 819);
  const next = charges.current();
  assert.equal(next.reservationId, 2);
  assert.equal(next.startIndex, house.energy);
  const first = charges.byId(1);
  assert.equal(first.endIndex, next.startIndex);
  assert.equal(first.energyDeciKwh, 234);
});

test('rule 9 — the closed charge is one custom line of the stay, once, with its history entry', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 23.4);
  evCharging.setPayer({ reservationId: null });
  assert.equal(house.sold.length, 1);
  const [sale] = house.sold;
  assert.equal(sale.reservationId, 1);
  assert.equal(sale.amountCents, 819);
  assert.match(sale.label, /^Recharge véhicule électrique · 23,4 kWh × 0,35/);
  assert.deepEqual({ field: sale.history.field, label: sale.history.label }, { field: 'extraSale', label: 'Recharge VE' });
  assert.match(sale.history.to, /^23,4 kWh · 8,19/);
  assert.equal(charges.byId(1).lineId, 101);
  assert.equal(charges.current(), null);
  evCharging.setPayer({ reservationId: null });
  assert.equal(house.sold.length, 1, 'closing twice writes nothing more');
});

test('rule 10 — under 0,1 kWh nothing is billed: no line, no history entry', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(30, 0.04);
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.billed, false);
  assert.equal(house.sold.length, 0);
  assert.equal(charges.byId(1).lineId, null);
});

test('rule 7 — a silent house, or no index at all, refuses the switch to a guest', () => {
  const { evCharging, house, charges } = build();
  house.pollAt = new Date(house.clock.getTime() - 6 * 60 * 1000);
  let out = evCharging.setPayer({ reservationId: 1 });
  assert.deepEqual([out.ok, out.status, out.code, out.message], [false, 409, 'EV_HOUSE_SILENT', 'La maison ne répond pas : impossible de relever le compteur.']);
  assert.equal(charges.current(), null);
  house.pollAt = house.clock;
  house.noEnergy = true;
  out = evCharging.setPayer({ reservationId: 1 });
  assert.equal(out.code, 'EV_HOUSE_SILENT');
});

test('rule 11 — closing towards the owner while the house is silent uses the last index and flags it', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 5);
  house.pollAt = new Date(house.clock.getTime() - 20 * 60 * 1000);
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.ok, true);
  assert.equal(out.billed, true);
  assert.equal(charges.byId(1).flag, 'stale-index');
  assert.match(house.sold[0].history.to, /index relevé à/);
});

test('rule 11 — a meter that went backwards bills nothing and flags the charge', () => {
  const { evCharging, house, charges } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.energy = 3;
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.billed, false);
  assert.equal(out.flag, 'meter-reset');
  assert.equal(charges.byId(1).flag, 'meter-reset');
  assert.equal(house.sold.length, 0);
});

test('rule 4 — a stay that is not in residence cannot be billed; the same payer again changes nothing', () => {
  const { evCharging, charges } = build({ stays: [1] });
  assert.equal(evCharging.setPayer({ reservationId: 2 }).code, 'EV_STAY_NOT_IN_RESIDENCE');
  evCharging.setPayer({ reservationId: 1 });
  const id = charges.current().id;
  assert.equal(evCharging.setPayer({ reservationId: 1 }).unchanged, true);
  assert.equal(charges.current().id, id);
});

test('edge — the price changed during a charge: the running charge keeps its price, the next one takes the new one', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  house.price = 0.5;
  tick(60, 10);
  evCharging.setPayer({ reservationId: 2 });
  assert.equal(house.sold[0].amountCents, 350);
  assert.equal(charges.current().priceCentsPerKwh, 50);
});

test('edge — a line the stay’s note refuses never leaves the charge stuck: it closes flagged « sale-refused » with its figures, nothing is lost', () => {
  const { evCharging, house, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 4);
  house.refuseSale = 'STAY_SETTLED';
  const out = evCharging.setPayer({ reservationId: null });
  assert.equal(out.ok, true);
  assert.equal(out.billed, false);
  assert.equal(out.flag, 'sale-refused');
  assert.deepEqual(out.notes, ['La note du séjour a refusé la ligne (4,0 kWh · 1,40 €) : ligne à saisir à la main']);
  assert.equal(charges.current(), null);
  const row = charges.byId(1);
  assert.deepEqual([row.flag, row.energyDeciKwh, row.amountCents, row.lineId], ['sale-refused', 40, 140, null]);
});

test('rule 1 — no socket or no price, nothing is set up and the switch is refused', () => {
  const { evCharging, house } = build();
  house.price = null;
  assert.equal(evCharging.setPayer({ reservationId: 1 }).code, 'EV_NOT_CONFIGURED');
  assert.equal(evCharging.operatorView().configured, false);
  assert.deepEqual(evCharging.selection(), []);
});
