// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 43 (loop r4 R4-2; reads rule 41) — the rank origin column holds the line's OWN (or carried) value only:
// the held line, onto which the SAS merges every session of the resource, never inherits the rest line's rank from the session it holds.
process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addBath, db, isoPlus, openOrdering, seedStay, sell,
} = fx;
const { skipWithout, optionalPlugin } = require('../../sdk/testing');

const BATH = addBath({ id: 3896, price: 30 });
sell('resource', BATH);
db.prepare("UPDATE resources SET hourlyNextDayRate = 20, hourlyEveningStart = '20:00', hourlyEveningRate = 50, hourlyNextEveningRate = 30, showsPlanningCard = 1 WHERE id = ?").run(BATH);
db.prepare('INSERT OR REPLACE INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (1, ?, 30, 0)').run(BATH);
const model = () => require('../../hourly-resources/schedulingModel').create(db);
const { createSasStep } = optionalPlugin(() => require('../../hourly-resources/sasStep'));

const columns = (stayId) => db.prepare('SELECT lineId, rankAfterMinutes FROM reservation_resources WHERE reservationId = ? ORDER BY lineId').all(stayId);
const storedBlocks = (stayId, shiftDays) => db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').all(stayId)
  .flatMap((r) => (r.sessions ? JSON.parse(r.sessions) : []))
  .map((s) => ({ resourceId: BATH, date: shiftDays ? isoPlus(Number(shiftDays) + Math.round((new Date(s.date) - new Date(isoPlus(0))) / 86400000)) : s.date, start: s.start, end: s.end }));

for (const variant of ['fiche re-save', 'second app order']) {
  test(`R4-2 — the held line keeps a NULL rank column, a moved block bills the commit's own verdict (${variant})`, { skip: skipWithout(['hourly-resources']) }, async () => {
    const day = variant === 'fiche re-save' ? 3 : 8;
    const stayId = seedStay({ start: day - 1, end: day + 4, checkedIn: 0 });
    db.prepare(`INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement)
      VALUES (?, ?, 1, 30, 1, 'per_hour', 30, 0, 0)`).run(stayId, BATH);
    db.prepare('UPDATE reservations SET finalPrice = finalPrice + 30, balanceAmount = balanceAmount + 30 WHERE id = ?').run(stayId);
    const ctx = await openOrdering(stayId);
    try {
      const lines = [{ kind: 'resource', id: BATH, sessions: [{ date: isoPlus(day), start: '20:00', end: '22:00' }] }];
      assert.equal((await ctx.call('POST', '/public/v1/guest/orders', { lines, payment: 'note' })).status, 200);
      const reservation = { id: stayId, propertyId: 1, startDate: isoPlus(day - 1), endDate: isoPlus(day + 4), checkInTime: '15:00', checkOutTime: '10:00' };
      const sas = createSasStep({ scheduling: () => model(), reservations: {} });
      sas.hook.write(db, reservation, { blocks: storedBlocks(stayId), resourceIds: [BATH] });

      if (variant === 'fiche re-save') {
        const replay = db.prepare('SELECT * FROM reservation_resources WHERE reservationId = ? ORDER BY lineId').all(stayId)
          .map((r) => ({ ...r, sessions: r.sessions ? JSON.parse(r.sessions) : [] }));
        require('../../../domains/reservations/models/bookingLinesModel').replaceResources(stayId, replay);
      } else {
        const lines2 = [{ kind: 'resource', id: BATH, sessions: [{ date: isoPlus(day + 1), start: '10:00', end: '11:00' }] }];
        assert.equal((await ctx.call('POST', '/public/v1/guest/orders', { lines: lines2, payment: 'note' })).status, 200);
        sas.hook.write(db, reservation, { blocks: storedBlocks(stayId), resourceIds: [BATH] });
      }
      const held = columns(stayId)[0];
      assert.ok(!(Number(held.rankAfterMinutes) > 0), `the held line carries no rank (got ${held.rankAfterMinutes})`);

      const moved = storedBlocks(stayId, 1);
      const verdict = model().validateBlocks({ reservation, blocks: moved, resourceIds: [BATH], now: new Date() });
      assert.equal(verdict.ok, true, JSON.stringify(verdict));
      sas.hook.write(db, reservation, { blocks: moved, resourceIds: [BATH] });
      const stored = model().storedSupplements({ id: stayId, propertyId: 1 });
      assert.equal(stored.reduce((s, x) => s + x.amount, 0), verdict.supplements.reduce((s, x) => s + x.amount, 0), 'the next commit bills as the commit judged');
    } finally { await ctx.close(); }
  });
}
