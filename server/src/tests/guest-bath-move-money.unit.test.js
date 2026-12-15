// specs/guest-app/guest-bath-session-move.md rules 10-12 — the money of a bath session moved between the day and the evening band, both ways:
// day → evening → day → evening × what the evening supplement line has collected × note / card × offered. A dearer band owes the difference; a cheaper one
// keeps what is collected (never refunded, never OVERPAID, never a credit) and lowers what is not; a move back to a band already paid owes nothing twice.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const schedulingModel = require('../plugins/hourly-resources/schedulingModel');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const extraSale = require('../domains/reservations/utils/extraSale');
const { toCents } = require('../shared/money');
const { liveHourlyResources } = require('./hourlyResourcesFixture');


seed();
liveHourlyResources();
const now = new Date();
const bath = Number(db.prepare("INSERT INTO resources (name, price, priceType, quantity, heatUpMinutes, hourlyEveningStart, hourlyEveningRate, openTime, closeTime, slotDuration) VALUES ('Bain', 30, 'per_hour', 1, 0, '18:00', 50, '08:00', '23:00', 60)").run().lastInsertRowid);
for (let id = 9701; id <= 9704; id += 1) db.prepare('INSERT INTO resource_properties (propertyId, resourceId) VALUES (?, ?)').run(id, bath);

const SUPPLEMENT = 2000;
const scheduling = schedulingModel.create(db);
const portOf = (id) => ({
  need: (resourceId, sessions) => Math.round(scheduling.eveningNeed({ resourceId, propertyId: row(id).propertyId, sessions }) * 100),
  lines: (reservationId, resourceId) => scheduling.eveningLines({ reservation: row(reservationId), resourceId }).map((l) => ({ lineId: l.lineId, cents: Math.round(l.amount * 100) })),
});
const eveningLines = (id) => db.prepare("SELECT * FROM reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ? ORDER BY lineId").all(id, `evening:resource:${bath}`);
const billed = (id) => eveningLines(id).reduce((sum, line) => sum + toCents(line.amount), 0);
const sessionOf = (id) => JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions)[0];

function bathStay(propertyId, options = {}) {
  const id = stay({ propertyId, ...options });
  const day = row(id).startDate;
  const sold = extraSale.sell(id, [{ articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: day, start: '10:00', end: '11:00', equipment: 2 }] }], { source: 'shop', now });
  assert.equal(sold.status, 200, JSON.stringify(sold));
  return { id, day };
}
const move = (day, from, to, extra = {}) => ({
  resourceId: bath, date: day, start: from, to, ...extra,
});
function run(id, moves, { payment = 'none', card = false } = {}) {
  const time = row(id).checkInTime;
  const quote = atc.quote(id, { time, sessionMoves: moves, evening: portOf(id), now });
  assert.equal(quote.status, 200, JSON.stringify(quote));
  const asked = Math.max(0, quote.totalCents);
  const mode = asked > 0 ? (card ? 'card' : 'note') : 'none';
  const done = atc.apply(id, {
    time, sessionMoves: moves, evening: portOf(id), now, payment: mode, acceptedTotalCents: quote.totalCents,
    ...(mode === 'card' ? { paid: { amountCents: asked, paidDate: '2026-12-03', ref: '9', source: 'guestOrder' }, orderRef: 'order:9' } : {}), // date-literal-ok: a recorded value
  });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(done.totalCents, quote.totalCents, 'the quoted money is what the write moves');
  return { quote, done };
}

const COLLECTED = {
  uncollected: () => {},
  'collected in the arrival complement': (id) => db.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = '2026-12-01' WHERE id = ?").run(id), // date-literal-ok: a recorded value
  'collected by card': () => {},
};

for (const [stateName, collect] of Object.entries(COLLECTED)) {
  for (const channel of ['note', 'card']) {
    if (stateName === 'collected by card' && channel !== 'card') continue;
    test(`${stateName} / ${channel} — day → evening → day → evening`, () => {
      const { id, day } = bathStay(9701);
      const base = toCents(row(id).finalPrice);
      const up = run(id, [move(day, '10:00', '19:00')], { card: channel === 'card' });
      assert.equal(up.quote.totalCents, SUPPLEMENT, 'a dearer band owes the difference');
      assert.equal(billed(id), SUPPLEMENT);
      assert.equal(toCents(row(id).finalPrice), base + SUPPLEMENT);
      collect(id);
      const afterUp = row(id);
      const down = run(id, [move(day, '19:00', '10:00')]);
      const collectedNow = stateName !== 'uncollected' || channel === 'card';
      if (collectedNow) {
        assert.equal(down.quote.totalCents, 0, 'nothing is refunded nor asked');
        assert.equal(billed(id), SUPPLEMENT, 'the collected supplement stays billed');
        assert.equal(toCents(row(id).finalPrice), base + SUPPLEMENT);
        assert.equal(down.done.eveningKeptCents, SUPPLEMENT);
        assert.equal(down.done.overpaidCents || 0, 0);
      } else {
        assert.equal(down.quote.totalCents, -SUPPLEMENT, 'the note goes down');
        assert.equal(billed(id), 0);
        assert.equal(toCents(row(id).finalPrice), base);
        assert.equal(down.done.eveningLoweredCents, SUPPLEMENT);
      }
      assert.deepEqual([sessionOf(id).start, sessionOf(id).equipment], ['10:00', 2], 'the session is the same one, attributes kept');
      const again = run(id, [move(day, '10:00', '19:00')], { card: channel === 'card' });
      assert.equal(again.quote.totalCents, collectedNow ? 0 : SUPPLEMENT, collectedNow ? 'a band already paid owes nothing twice' : 'a lowered note is asked again');
      assert.equal(billed(id), SUPPLEMENT);
      assert.equal(toCents(row(id).finalPrice), base + SUPPLEMENT);
      assert.ok(toCents(row(id).complementAmount) >= 0 && afterUp.id === id);
    });
  }
}

test('an offered evening supplement stays offered, moved either way', () => {
  const { id, day } = bathStay(9702);
  run(id, [move(day, '10:00', '19:00')]);
  const [line] = eveningLines(id);
  db.prepare('UPDATE reservation_custom_options SET offered = 1 WHERE id = ?').run(line.id);
  const before = toCents(row(id).finalPrice);
  const down = run(id, [move(day, '19:00', '10:00')]);
  assert.equal(down.quote.totalCents <= 0, true);
  const up = run(id, [move(day, '10:00', '19:00')]);
  assert.equal(up.quote.totalCents, 0, 'an offered supplement is not asked again');
  assert.equal(eveningLines(id).every((l) => Number(l.offered) === 1), true);
  assert.equal(toCents(row(id).finalPrice), before);
});

test('a move to another day keeps the session whole and clears its « Démarrer » tick; the same day keeps it', () => {
  const { id, day } = bathStay(9703);
  const ticked = JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions).map((s) => ({ ...s, ignitionDone: true, done: true }));
  db.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ?').run(JSON.stringify(ticked), id);
  const sameDay = atc.apply(id, { time: row(id).checkInTime, payment: 'none', evening: portOf(id), now, sessionMoves: [{ resourceId: bath, date: day, start: '10:00', to: '12:00', heating: true }] });
  assert.equal(sameDay.status, 200, JSON.stringify(sameDay));
  assert.deepEqual([sessionOf(id).start, sessionOf(id).ignitionDone, sessionOf(id).done, sessionOf(id).equipment], ['12:00', true, true, 2]);
  const next = new Date(`${day}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const toDate = next.toISOString().slice(0, 10);
  const other = atc.apply(id, { time: row(id).checkInTime, payment: 'none', evening: portOf(id), now, sessionMoves: [{ resourceId: bath, date: day, start: '12:00', to: '09:00', toDate, heating: true }] });
  assert.equal(other.status, 200, JSON.stringify(other));
  assert.deepEqual([sessionOf(id).date, sessionOf(id).start, sessionOf(id).end, sessionOf(id).ignitionDone, sessionOf(id).done, sessionOf(id).equipment], [toDate, '09:00', '10:00', undefined, true, 2]);
});

for (const [name, route] of [['the balance (solde)', { inComplement: 0, soldeContribTtc: 20, flag: 'balancePaid' }], ['the deposit (acompte)', { inComplement: 0, acompteContribTtc: 20, flag: 'depositPaid' }]]) {
  test(`an evening supplement collected in ${name} is kept when the session goes back to the day, never OVERPAID`, () => {
    const { id, day } = bathStay(name.includes('balance') ? 9704 : 9701);
    run(id, [move(day, '10:00', '19:00')]);
    const [line] = eveningLines(id);
    db.prepare('UPDATE reservation_custom_options SET inComplement = 0, acompteContribTtc = ?, soldeContribTtc = ? WHERE id = ?').run(route.acompteContribTtc || null, route.soldeContribTtc || null, line.id);
    db.prepare(`UPDATE reservations SET ${route.flag} = 1 WHERE id = ?`).run(id);
    const before = toCents(row(id).finalPrice);
    const down = atc.quote(id, { time: row(id).checkInTime, sessionMoves: [move(day, '19:00', '10:00')], evening: portOf(id), now });
    assert.deepEqual([down.status, down.totalCents, down.eveningKeptCents], [200, 0, SUPPLEMENT], JSON.stringify(down));
    const done = atc.apply(id, { time: row(id).checkInTime, sessionMoves: [move(day, '19:00', '10:00')], payment: 'none', evening: portOf(id), now });
    assert.equal(done.status, 200, JSON.stringify(done));
    assert.equal(toCents(row(id).finalPrice), before);
    assert.equal(billed(id), SUPPLEMENT);
  });
}
