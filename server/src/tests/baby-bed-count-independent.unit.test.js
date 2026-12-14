// specs/options/baby-bed-count-independent.md §7 items 1-3, 7 — the cots count is chosen freely and bounded by the free stock only:
// the fiche's save (rules 3-4), the supplement that bills the chosen count (rule 9).
// The public API's half (items 4-5) and the composed placement (item 6) live in their plugins' test folders.
const test = require('node:test');
const assert = require('node:assert/strict');

const { db, inDays, freshProperty, addStay } = require('./datesTakenFixture');
const controller = require('../domains/reservations/controllers/reservationsController');
const { buildBabyBedSupplementLine } = require('../domains/catalogue/utils/babyBedSupplement');
const { addDays } = require('../shared/dateDays');

const FROM = inDays(60);
const TO = addDays(FROM, 3);

function threeCots() {
  db.prepare('DELETE FROM reservations').run();
  db.prepare('DELETE FROM resources').run();
  db.prepare("INSERT INTO resources (name, quantity, price, priceType) VALUES ('Lit bébé', 3, 0, 'free')").run();
}

// A stay with the given party, saved with `babyBeds` cots.
async function saveWith({ babies, children, babyBeds }) {
  const propertyId = freshProperty();
  const id = addStay({ propertyId, start: FROM, end: TO, extra: { babies, children, babyBeds: 0 } });
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await controller.update({
    params: { id: String(id) },
    query: {},
    user: { roles: ['admin'] },
    body: {
      propertyId, clientId: 1, startDate: FROM, endDate: TO, checkInTime: '16:00', checkOutTime: '10:00', platform: 'direct',
      adults: 2, children, teens: 0, babies, babyBeds,
      customPrice: 300, depositAmount: 90, balanceAmount: 210,
      forceMinNights: true, forceMaxNights: true, forceChangeover: true, forceCapacity: true,
    },
  }, res);
  return res;
}

test('rules 2-3 — one baby, three cots free: three cots are accepted, a fourth meets the stock refusal', async () => {
  threeCots();
  const three = await saveWith({ babies: 1, children: 0, babyBeds: 3 });
  assert.equal(three.statusCode, 200, JSON.stringify(three.body));
  threeCots();
  const four = await saveWith({ babies: 1, children: 0, babyBeds: 4 });
  assert.equal(four.statusCode, 400);
  assert.match(four.body.error, /Lits bébé indisponibles: 3 restant/);
});

test('rule 1 — no baby, one child: a cot is accepted', async () => {
  threeCots();
  const res = await saveWith({ babies: 0, children: 1, babyBeds: 1 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('rule 4 — no baby and no child: a cot is refused with its own sentence', async () => {
  threeCots();
  const res = await saveWith({ babies: 0, children: 0, babyBeds: 1 });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Un lit bébé demande au moins un bébé ou un enfant dans le groupe.');
});

test('rule 9 — the supplement bills the chosen count: two cots for one baby, ten euros', () => {
  const line = buildBabyBedSupplementLine({
    option: { id: 42, title: 'Lit bébé', price: 5, priceType: 'per_stay', autoOptionType: 'baby_bed', autoEnabled: 1 }, babyBeds: 2,
  });
  assert.equal(line.totalPrice, 10);
});
