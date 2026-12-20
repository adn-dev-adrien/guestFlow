// specs/resources/resource-hourly-scheduling.md rule 19 and rule 20 (loop Dec r2 hourly-resources-4 and « seen outside ») — a session SOLD on a stay (shop, SAS, fiche extras) is judged by the
// planning through the `hourly-slot` fulfilment adapter, here registered over a real scheduler: an unanchored start and a session past closing are refused with their own answer
// « Séance hors des créneaux de la ressource. » (SESSION_OUT_OF_HOURS), a slot another stay holds stays SLOT_TAKEN, and a start chained to a use is sold.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const extraSale = require('../domains/reservations/utils/extraSale');
const { liveHourlyResources, registerHourlySlotFulfilment } = require('./hourlyResourcesFixture');
const { skipWithout } = require('../plugins/sdk/testing');

seed();
liveHourlyResources();
const skip = skipWithout(['hourly-resources']);
if (!skip) registerHourlySlotFulfilment(db);
const now = new Date();
const bathId = Number(db.prepare("INSERT INTO resources (name, price, priceType, quantity, heatUpMinutes, hourlyEveningStart, hourlyEveningRate, openTime, closeTime, slotDuration, turnoverMinutes, showsPlanningCard, minimumUsageMinutes) VALUES ('Bain posé', 30, 'per_hour', 1, 0, '18:00', 50, '11:00', '22:00', 60, 15, 1, 60)").run().lastInsertRowid);
for (let p = 9701; p <= 9704; p += 1) db.prepare('INSERT INTO resource_properties (propertyId, resourceId) VALUES (?, ?)').run(p, bathId);
const stored = (id) => db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?').all(id, bathId).flatMap((r) => (r.sessions ? JSON.parse(r.sessions) : []));
const WORDS = 'Séance hors des créneaux de la ressource.';

function sellOn(id, start, end, source = 'shop') {
  const day = addDaysToIsoDate(row(id).startDate, 1);
  return extraSale.sell(id, [{ articleRef: `resource:${bathId}`, quantity: 1, sessions: [{ date: day, start, end }] }], { source, now });
}

test('an unanchored 16:15 is refused as out of the resource\'s slots, from the shop, the SAS and the fiche, nothing stored (rule 20)', { skip }, () => {
  const a = stay({ propertyId: 9701 });
  for (const source of ['shop', 'sas', 'fiche']) {
    const answer = sellOn(a, '16:15', '17:15', source);
    assert.equal(answer.status, 409, `${source} ${JSON.stringify(answer.body)}`);
    assert.deepEqual([answer.body.code, answer.body.error], ['SESSION_OUT_OF_HOURS', WORDS], source);
  }
  assert.deepEqual(stored(a), []);
});

test('a 21:30 session running past the closing is refused as out of the resource\'s slots (rule 20)', { skip }, () => {
  const a = stay({ propertyId: 9701 });
  const answer = sellOn(a, '21:30', '22:30', 'fiche');
  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.deepEqual([answer.body.code, answer.body.error], ['SESSION_OUT_OF_HOURS', WORDS]);
  assert.deepEqual(stored(a), []);
});

test('a slot another stay holds stays refused as taken (…SLOT_TAKEN), and a start chained to a use is sold (rule 19)', { skip }, () => {
  const a = stay({ propertyId: 9701 });
  const c = stay({ propertyId: 9702, startDate: row(a).startDate });
  assert.equal(sellOn(a, '16:00', '17:00').status, 200);
  const taken = sellOn(c, '16:00', '17:00');
  assert.equal(taken.status, 409);
  assert.match(taken.body.code, /SLOT_TAKEN$/, JSON.stringify(taken.body));
  assert.equal(sellOn(a, '17:15', '18:15').status, 200, 'chained after its own 16:00 + 15 min reset');
});

test('the quote lists the same refusal before anything is sold (rule 20)', { skip }, () => {
  const a = stay({ propertyId: 9701 });
  const day = addDaysToIsoDate(row(a).startDate, 1);
  const quote = extraSale.quote(a, [{ articleRef: `resource:${bathId}`, quantity: 1, sessions: [{ date: day, start: '16:15', end: '17:15' }] }], { source: 'sas', now });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  assert.deepEqual(quote.refusals.map((r) => [r.code, r.message]), [['SESSION_OUT_OF_HOURS', WORDS]]);
});
