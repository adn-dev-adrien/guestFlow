// specs/guest-app/guest-app.md rules 82, 114 and specs/resources/hourly-resource-quantity-and-sas-scheduling.md rules 22, 39, 41 (loop r3 R3-2, R3-3) — the rank origin of an app order's « rest » line
// is stored on the line, so the arrival SAS ranks its evening as the order priced it (never a second time), and a legacy OFFERED line (billed units gross of the free hour) credits no phantom evening.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addBath, db, isoPlus, openOrdering, seedStay, sell,
} = fx;
const { skipWithout } = require('../../sdk/testing');

const BATH = addBath({ id: 3895, price: 30 });
sell('resource', BATH);
db.prepare("UPDATE resources SET hourlyNextDayRate = 20, hourlyEveningStart = '20:00', hourlyEveningRate = 50, hourlyNextEveningRate = 30, showsPlanningCard = 1 WHERE id = ?").run(BATH);
const FREE = (minutes) => db.prepare('INSERT OR REPLACE INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (1, ?, 30, ?)').run(BATH, minutes);
const schedulingModel = () => require('../../hourly-resources/schedulingModel').create(db);

// One bath, one slot: every test lives on a day of its own.
let nextDay = 2;
function stayHolding(line) {
  day = nextDay; nextDay += 1;
  const stayId = seedStay({ start: day - 1, end: day + 3, checkedIn: 0 });
  db.prepare(`INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, sessions)
    VALUES (?, ?, ?, ?, ?, 'per_hour', ?, ?, 0, ?)`).run(stayId, BATH, line.q, line.u, line.b, line.t, line.offered ? 1 : 0, line.s ? JSON.stringify(line.s) : null);
  db.prepare('UPDATE reservations SET finalPrice = finalPrice + ?, balanceAmount = balanceAmount + ? WHERE id = ?').run(line.t, line.t, stayId);
  return stayId;
}
let day = 2;
const supplementsOf = (stayId) => schedulingModel().storedSupplements({ id: stayId, propertyId: 1 });

const CASES = [
  { name: 'free 60, 2 h held, 19-22', free: 60, held: { q: 2, u: 30, b: 1, t: 30 }, start: '19:00', end: '22:00' },
  { name: 'free 60, 2 h held, 18-22', free: 60, held: { q: 2, u: 30, b: 1, t: 30 }, start: '18:00', end: '22:00' },
  { name: 'free 0, 1 h held, 19-21', free: 0, held: { q: 1, u: 30, b: 1, t: 30 }, start: '19:00', end: '21:00' },
  { name: 'free 0, 1 h held, 20-22', free: 0, held: { q: 1, u: 30, b: 1, t: 30 }, start: '20:00', end: '22:00' },
  { name: 'free 0, 2 h held, 19-22', free: 0, held: { q: 2, u: 25, b: 2, t: 50 }, start: '19:00', end: '22:00' },
];

for (const c of CASES) {
  test(`R3-2 — an app order's rest line keeps its rank origin: the arrival SAS adds no evening again (${c.name})`, { skip: skipWithout(['hourly-resources']) }, async () => {
    FREE(c.free);
    const stayId = stayHolding(c.held);
    const ctx = await openOrdering(stayId);
    try {
      const lines = [{ kind: 'resource', id: BATH, sessions: [{ date: isoPlus(day), start: c.start, end: c.end }] }];
      const placed = await ctx.call('POST', '/public/v1/guest/orders', { lines, payment: 'note' });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      assert.deepEqual(supplementsOf(stayId), [], 'the order already bills this evening');
      const rest = db.prepare('SELECT rankAfterMinutes FROM reservation_resources WHERE reservationId = ? ORDER BY lineId DESC LIMIT 1').get(stayId);
      assert.ok(Number(rest.rankAfterMinutes) > 0, 'the rank origin is stored on the line');
      // A fiche re-save replays the stored lines through the booking lines writer: the rank origin is carried, the SAS still owes nothing.
      const lines2 = db.prepare('SELECT * FROM reservation_resources WHERE reservationId = ? ORDER BY lineId').all(stayId)
        .map((r) => ({ ...r, sessions: r.sessions ? JSON.parse(r.sessions) : [] }));
      const stripped = lines2.map(({ rankAfterMinutes, ...line }) => ({ ...line, sessions: line.sessions.map(({ rankAfterMinutes: x, ...s }) => s) }));
      require('../../../domains/reservations/models/bookingLinesModel').replaceResources(stayId, stripped);
      assert.ok(Number(db.prepare('SELECT rankAfterMinutes FROM reservation_resources WHERE reservationId = ? ORDER BY lineId DESC LIMIT 1').get(stayId).rankAfterMinutes) > 0, 'carried by the re-save');
      assert.deepEqual(supplementsOf(stayId), []);
    } finally { await ctx.close(); }
  });
}

test('R3-2 — the SAS step re-placing the same blocks owes nothing, on the first commit and on the next one', { skip: skipWithout(['hourly-resources']) }, async () => {
  FREE(60);
  const stayId = stayHolding({ q: 2, u: 30, b: 1, t: 30 });
  const ctx = await openOrdering(stayId);
  try {
    const lines = [{ kind: 'resource', id: BATH, sessions: [{ date: isoPlus(day), start: '19:00', end: '22:00' }] }];
    assert.equal((await ctx.call('POST', '/public/v1/guest/orders', { lines, payment: 'note' })).status, 200);
    const reservation = { id: stayId, propertyId: 1, startDate: isoPlus(day - 1), endDate: isoPlus(day + 3), checkInTime: '15:00', checkOutTime: '10:00' };
    const model = schedulingModel();
    const stored = db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').all(stayId).flatMap((r) => (r.sessions ? JSON.parse(r.sessions) : []));
    const blocks = stored.map((s) => ({ resourceId: BATH, date: s.date, start: s.start, end: s.end }));
    assert.equal(blocks.length, 2);
    const verdict = model.validateBlocks({ reservation, blocks, resourceIds: [BATH], now: new Date() });
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
    assert.deepEqual(verdict.supplements, []);
    const { createSasStep } = require('../../hourly-resources/sasStep');
    createSasStep({ scheduling: () => model, reservations: {} }).hook.write(db, reservation, { blocks, resourceIds: [BATH] });
    assert.deepEqual(supplementsOf(stayId), [], 'the next commit, run on the rewritten sessions');
  } finally { await ctx.close(); }
});

test('R3-2 — a fiche re-save keeps the rank origin: the stored sessions round-trip through the engine input', { skip: skipWithout(['hourly-resources']) }, async () => {
  FREE(0);
  const { createHourlyContributor } = require('../../hourly-resources/pricing');
  const resource = { priceType: 'per_hour', showsPlanningCard: 1, price: 30, hourlyNextDayRate: 20, hourlyEveningRate: 50, hourlyNextEveningRate: 30, hourlyEveningStart: '20:00', slotDuration: 60, openTime: '08:00', closeTime: '22:00', minimumUsageMinutes: 60, freeMinutes: 0 };
  const sessions = [{ date: isoPlus(day), start: '20:00', end: '22:00', rankAfterMinutes: 60 }];
  const viaSessions = createHourlyContributor().priceLine({ resource, selected: { sessions }, sold: false });
  const viaLine = createHourlyContributor().priceLine({ resource, selected: { sessions: [{ date: isoPlus(day), start: '20:00', end: '22:00' }], rankAfterMinutes: 60 }, sold: false });
  assert.equal(viaSessions.totalPrice, 60);
  assert.equal(viaSessions.totalPrice, viaLine.totalPrice);
});

test('R3-3 — a legacy OFFERED line (billed units gross of the free hour) placed in the evening still owes the evening', { skip: skipWithout(['hourly-resources']) }, () => {
  FREE(60);
  for (const legacy of [{ b: 1 }, { b: 0 }]) {
    const stayId = stayHolding({
      q: 1, u: 30, b: legacy.b, t: 0, offered: true, s: [{ date: isoPlus(day), start: '20:00', end: '21:00' }],
    });
    assert.deepEqual(supplementsOf(stayId).map((s) => s.amount), [20], `billed ${legacy.b}`);
  }
});
