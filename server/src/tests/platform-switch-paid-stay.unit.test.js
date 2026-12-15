// specs/reservations/reservation-save-keeps-pricing.md rule 22 (loop r3 prod-data-r3-1) — changing « Plateforme » on a stay whose money is closed
// (started, or something collected) never re-prices it: 409 PLATFORM_CHANGE_MOVES_PAID_MONEY, nothing written, when the save would move the
// price, the tourist tax or the amount of a paid bucket. A money-neutral switch and a stay with no money collected keep passing.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, createStay, rowOf, save, mark } = require('./ledgerFixture');
const { setDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');

const MONEY = ['finalPrice', 'touristTaxTotal', 'depositAmount', 'balanceAmount', 'depositPaid', 'platform'];
const moneyOf = (id) => Object.fromEntries(MONEY.map((field) => [field, rowOf(id)[field]]));

test('prod-data-r3-1: a direct stay with its acompte collected, switched to a platform, is refused and unchanged', async () => {
  const id = createStay();
  mark(id, { depositPaid: true });
  const before = moneyOf(id);
  for (const platform of ['Airbnb', 'Booking', 'Lodgify']) {
    const res = await save(id, { platform });
    assert.equal(res.statusCode, 409, platform);
    assert.equal(res.body.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY', platform);
    assert.deepEqual(moneyOf(id), before, platform);
  }
});

test('prod-data-r3-1: a started direct stay with nothing collected is refused too when the switch moves its tax', async () => {
  const id = createStay();
  db.prepare("UPDATE reservations SET startDate = date('now', '-1 day'), endDate = date('now', '+2 day') WHERE id = ?").run(id);
  const before = moneyOf(id);
  const res = await save(id, { platform: 'Airbnb', startDate: rowOf(id).startDate, endDate: rowOf(id).endDate });
  assert.equal(res.body.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY');
  assert.deepEqual(moneyOf(id), before);
});

test('prod-data-r3-1: a future stay with nothing collected is re-priced as today', async () => {
  const id = createStay();
  const res = await save(id, { platform: 'Airbnb' });
  assert.equal(res.statusCode, 200);
  assert.equal(rowOf(id).platform, 'Airbnb');
});

test('prod-data-r3-1: a switch that leaves the money unchanged passes on a paid stay', async () => {
  const id = createStay({ platform: 'Booking' });
  mark(id, { balancePaid: true });
  const before = moneyOf(id);
  const res = await save(id, { platform: 'Airbnb' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const after = moneyOf(id);
  assert.equal(after.platform, 'Airbnb');
  assert.deepEqual({ ...after, platform: null }, { ...before, platform: null });
});

test('prod-data-r3-1: a save that keeps the platform on a paid stay is not judged by this guard', async () => {
  const id = createStay();
  mark(id, { depositPaid: true });
  const res = await save(id, {});
  assert.notEqual(res.body && res.body.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY');
});

test('prod-data-r3-1: Lodgify counted as a direct channel is still a different platform key (Lodgify -> direct on a paid stay is judged)', async () => {
  setDirectChannels(['Lodgify']);
  try {
    const id = createStay({ platform: 'Lodgify' });
    mark(id, { depositPaid: true });
    const before = moneyOf(id);
    const res = await save(id, { platform: 'direct' });
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY');
    assert.deepEqual(moneyOf(id), before);
  } finally {
    setDirectChannels([]);
  }
});

test('prod-data-r3-1: a stored NULL or blank platform saved as direct is no switch, even on a paid stay', () => {
  const { platformSwitchRefusal } = require('../domains/reservations/utils/savePriceGuards');
  const stored = { platform: null, depositPaid: 1, depositAmount: 100, balanceAmount: 200, finalPrice: 300, touristTaxTotal: 0 };
  const moved = { finalPrice: 350, depositAmount: 100, balanceAmount: 250, touristTaxTotal: 0 };
  assert.equal(platformSwitchRefusal(stored, moved, 'direct'), null);
  assert.equal(platformSwitchRefusal({ ...stored, platform: '  ' }, moved, 'direct'), null);
  assert.notEqual(platformSwitchRefusal(stored, moved, 'Booking'), null);
});
