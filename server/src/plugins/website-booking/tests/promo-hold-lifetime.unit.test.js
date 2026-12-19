// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 1 — a quote that is not a stay 72 h after its promo use was taken gives the use back;
// a converted quote keeps it, and the validity rule of the existing spec still applies.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('../../../tests/testDb');
const { stillHeld, HOLD_LIFETIME_MS } = require('../publicPromo');

const NOW = Date.parse('2026-12-20T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
const TODAY = '2026-12-20'; // date-literal-ok: the suite runs on its own clock, never the real today
const ago = (ms) => new Date(NOW - ms).toISOString();

function quote(over = {}) {
  const db = testDb();
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'clients', { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  const id = insertRow(db, 'reservations', {
    kind: 'devis', propertyId: 1, clientId: 1, startDate: '2027-05-10', endDate: '2027-05-14', devisStatus: 'draft', validUntil: '2027-01-01', ...over, // date-literal-ok: the suite runs on its own clock, never the real today
  });
  return { db, ref: `lodging:${id}` };
}

test('rule 1 — held for less than 72 h the use stays; past 72 h on an unpaid quote it is given back', () => {
  const { db, ref } = quote();
  assert.equal(stillHeld(db, ref, TODAY, ago(HOLD_LIFETIME_MS - 60 * 1000), NOW), true);
  assert.equal(stillHeld(db, ref, TODAY, ago(HOLD_LIFETIME_MS + 60 * 1000), NOW), false);
});

test('rule 1 — a quote that became a stay keeps its use whatever its age, and a deleted quote gives it back', () => {
  const { db, ref } = quote({ devisStatus: 'converted' });
  assert.equal(stillHeld(db, ref, TODAY, ago(10 * HOLD_LIFETIME_MS), NOW), true);
  assert.equal(stillHeld(db, 'lodging:999', TODAY, ago(1000), NOW), false);
});

test('the existing validity rule still holds: past its validity and unpaid, the use is given back whatever its age', () => {
  const { db, ref } = quote({ validUntil: '2026-12-01' }); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.equal(stillHeld(db, ref, TODAY, ago(1000), NOW), false);
});
