// specs/sas/arrival-sas-rework.md rules 26-29 — the breakfast ordered in Mon séjour: composition capped at the number of breakfasts (422 above), written like the
// arrival SAS writes it (hour, counts, bread, `breakfastComposedAt`), respected by the SAS defaults, replaced by a later order, and the staff push naming mornings, hour and persons.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, isoPlus, openOrdering, seedStay, sell,
} = require('./guestOrderFixtures');
const breakfastModel = require('../../../domains/catalogue/models/breakfastModel');
const labels = require('../orderLabels');
const {
  readComposition, compositionError, defaultsFor, breadFor,
} = require('../../../domains/catalogue/utils/breakfastComposition');

const ORDERS = '/public/v1/guest/orders';
const BREAKFAST = addOption({
  id: 411, title: 'Petit-déjeuner', priceType: 'per_person_per_night', price: 9, autoOptionType: 'breakfast', breakfastTime: '23:59', showsPlanningCard: 1,
});
sell('option', BREAKFAST, { maxQuantity: 20 });

const order = (mornings, persons, composition, time = '08:30') => ({
  lines: [{
    kind: 'breakfast', id: BREAKFAST, mornings, time, persons, ...(composition ? { composition } : {}),
  }],
  payment: 'note',
});
const row = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

async function withStay(fn, over = { adults: 4 }) {
  const stay = seedStay({ propertyId: 1, ...over });
  const ctx = await openOrdering(stay);
  try {
    await fn({ stay, ...ctx });
  } finally {
    await ctx.close();
  }
}

test('rule 26 — pure limits: one per person per group, bread N × ½, pastries preset to N', () => {
  const ok = readComposition({ coffee: 2, tea: 1, milk: 1, pastries: 3, cereals: 1, note: ' sans gluten ' });
  assert.equal(compositionError(ok, 4), null);
  assert.equal(ok.note, 'sans gluten');
  assert.match(compositionError(readComposition({ coffee: 3, tea: 2 }), 4), /boissons/);
  assert.match(compositionError(readComposition({ pastries: 3, cereals: 2 }), 4), /viennoiseries ou céréales/);
  // Amended 2026-12-05 — milk is one of the drinks: 3 coffees and 2 milks for 4 is one drink too many.
  assert.match(compositionError(readComposition({ coffee: 3, milk: 2 }), 4), /boissons/);
  assert.equal(compositionError(readComposition({ coffee: 3, milk: 1 }), 4), null);
  assert.equal(readComposition({ coffee: -1 }), null);
  assert.equal(readComposition({ coffee: 1.5 }), null);
  assert.equal(readComposition({ bread: 2 }), null, 'bread is never asked');
  assert.deepEqual(defaultsFor(4), { pastries: 4, cereals: 0, bread: 2 });
  assert.equal(breadFor(3), 1.5);
});

test('rule 26 — the server refuses a group above N with 422 BREAKFAST_COMPOSITION_INVALID, and writes nothing', async () => {
  await withStay(async ({ stay, call }) => {
    const res = await call('POST', ORDERS, order([isoPlus(1)], 3, { coffee: 2, tea: 2 }));
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'BREAKFAST_COMPOSITION_INVALID');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_orders WHERE reservationId = ?').get(stay).n, 0);
    assert.equal(row(stay).breakfastComposedAt, null);
  });
});

test('rules 27-28 — a sold breakfast writes the composition like the SAS: hour, counts, bread N × ½, breakfastComposedAt; a later order replaces it', async () => {
  await withStay(async ({ stay, call }) => {
    const res = await call('POST', ORDERS, order([isoPlus(1), isoPlus(2)], 4, { coffee: 2, tea: 1, pastries: 3, cereals: 1, milk: 1, note: 'sans gluten' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    let r = row(stay);
    assert.deepEqual([r.breakfastCoffee, r.breakfastTea, r.breakfastChocolate, r.breakfastMilk, r.breakfastPastries, r.breakfastCereals, r.breakfastBread, r.breakfastNote],
      [2, 1, 0, 1, 3, 1, 2, 'sans gluten']);
    assert.equal(r.breakfastTime, '08:30');
    assert.ok(r.breakfastComposedAt);
    const occurrences = JSON.parse(db.prepare('SELECT cardOccurrences FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(stay, BREAKFAST).cardOccurrences);
    assert.ok(occurrences.every((o) => o.time === '08:30'), 'the planning card reads the same hour as the SAS');
    const again = await call('POST', ORDERS, order([isoPlus(3)], 4, { coffee: 4, pastries: 4 }, '09:00'));
    assert.equal(again.status, 200, JSON.stringify(again.body));
    r = row(stay);
    assert.deepEqual([r.breakfastCoffee, r.breakfastTea, r.breakfastPastries, r.breakfastCereals, r.breakfastTime], [4, 0, 4, 0, '09:00']);
  });
});

test('rule 27 — the SAS defaults (pastries = persons, bread = persons × ½) no longer overwrite a composition entered in the app', async () => {
  await withStay(async ({ stay, call }) => {
    assert.equal((await call('POST', ORDERS, order([isoPlus(1)], 4, { coffee: 1, pastries: 1, cereals: 2 }))).status, 200);
    const sas = breakfastModel.getForReservation(stay);
    assert.deepEqual([sas.coffee, sas.pastries, sas.cereals, sas.bread], [1, 1, 2, 2], 'the SAS step opens pre-filled');
  });
});

test('rule 27 — a breakfast ordered with no composition leaves the stay\'s composition and the SAS defaults untouched', async () => {
  await withStay(async ({ stay, call }) => {
    assert.equal((await call('POST', ORDERS, order([isoPlus(1)], 4))).status, 200);
    assert.equal(row(stay).breakfastComposedAt, null);
    assert.equal(breakfastModel.getForReservation(stay).pastries, 4, 'never committed: pastries = persons');
  });
});

test('rule 29 — the staff push names the persons, the mornings and the hour', () => {
  const text = labels.pushText({
    payment: 'note', collectAt: 'departure', lines: [{
      kind: 'breakfast', title: 'Petit déjeuner', mornings: ['2099-07-11', '2099-07-12'], time: '08:30', persons: 4,
    }],
  }, { lodging: 'Le Gîte', firstName: 'Martin' });
  assert.equal(text, 'Le Gîte · Martin — Petit déjeuner 4 pers. sam. 11, dim. 12 à 8 h 30 (sur la note)');
});

// Review 2026-12-04 (rule 11 of specs/sas/arrival-sas-rework.md) — a breakfast is merged into the stay's own line: the order has no line of its own to take
// off, so the operator's cancel refuses it (the fiche does it) instead of marking it cancelled while its amount stays billed.
test('rule 11 — cancelling a note order whose breakfast is merged into the stay line is refused, nothing changes', async () => {
  await withStay(async ({ stay, call }) => {
    const placed = await call('POST', ORDERS, order([isoPlus(1)], 2, { coffee: 2, pastries: 2 }));
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const { orderId } = placed.body.data;
    const before = Number(row(stay).complementAmount);
    const out = await call('POST', `/api/guest-app/orders/${orderId}/cancel`);
    assert.equal(out.status, 409, JSON.stringify(out.body));
    assert.equal(db.prepare('SELECT status FROM guest_orders WHERE id = ?').get(orderId).status !== 'cancelled', true);
    assert.equal(Number(row(stay).complementAmount), before);
  });
});
