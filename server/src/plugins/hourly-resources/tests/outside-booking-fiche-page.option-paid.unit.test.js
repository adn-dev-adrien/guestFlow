// specs/resources/outside-booking-fiche-page.md rule 26 — a paid option whose quantity changes from the fiche is refused with its own code `OPTION_PAID` (never `LINE_PAID`, which the page
// answers by asking to confirm a refund: confirming would loop); the sale write is one transaction, so a refusal leaves the typed price and the options as they were.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const sale = (id, body) => f.callPage('writeSale', { id, body });

test('rule 26 — a paid option whose quantity changes: 409 OPTION_PAID with or without confirmRefund, nothing of the same write is kept', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] })).code, 200);
  assert.equal((await f.callPage('pay', { id, body: { tenders: f.card(5650), shortfall: null } })).code, 200);
  const before = (await f.callPage('getFiche', { id })).body.fiche;
  for (const confirmRefund of [false, true]) {
    const refused = await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 2 }], session: { adjustedCents: 3000 }, ...(confirmRefund ? { confirmRefund } : {}) });
    assert.deepEqual([refused.code, refused.body.code], [409, 'OPTION_PAID'], `confirmRefund ${confirmRefund}`);
    assert.match(refused.body.error, /mini SAS/);
    assert.equal(refused.body.field, optionRef(f.beer));
  }
  const after = (await f.callPage('getFiche', { id })).body.fiche;
  assert.deepEqual(after.options, before.options);
  assert.deepEqual(after.summary, before.summary);
  assert.equal(after.booking.sessionAdjustCents ?? null, before.booking.sessionAdjustCents ?? null);
});
