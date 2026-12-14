// specs/payments/quote-full-or-installments.md rule 5 and specs/payments/direct-installments.md rule 3a (Adrien, 2026-12-14) —
// installments are allowed only when the arrival is at least 3 calendar months after the anchor: the devis offer and the fiche.
const test = require('node:test');
const assert = require('node:assert/strict');

const plan = require('../domains/payments/utils/installmentPlan');
const { offerInstallments, countAtConversion } = require('../domains/pricing/utils/quoteInstallmentOffer');
const { createHarness, call } = require('./directInstallmentsFixtures');

// date-literal-ok: fixed dates of a pure date computation, the clock is injected
const offerOn = (over) => offerInstallments({ enabled: true, direct: true, open: true, validUntil: '2026-12-14', today: '2026-12-14', totalAmount: 900, startDate: '2027-03-14', ...over });

test('rule 5 — a devis dated 14/12 offers installments for an arrival on 14/03, not on 13/03', () => {
  assert.ok(offerOn({ startDate: '2027-03-14' }), 'exactly +3 months'); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.equal(offerOn({ startDate: '2027-03-13' }), null, 'one day less'); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.ok(offerOn({ startDate: '2027-09-01' })); // date-literal-ok: pure date arithmetic, nothing compares with today
});

test('rule 5 — month-end clamp: 30/11 + 3 months is 28/02 (29/02 in a leap year)', () => {
  assert.equal(plan.installmentsAllowedFor({ anchor: '2026-11-30', startDate: '2027-02-28' }), true); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.equal(plan.installmentsAllowedFor({ anchor: '2026-11-30', startDate: '2027-02-27' }), false); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.equal(plan.installmentsAllowedFor({ anchor: '2023-11-30', startDate: '2024-02-29' }), true); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.equal(plan.installmentsAllowedFor({ anchor: '2023-11-30', startDate: '2024-02-28' }), false); // date-literal-ok: pure date arithmetic, nothing compares with today
});

test('rule 5 — an expired devis counts from today, not from its validity date', () => {
  assert.equal(offerOn({ validUntil: '2026-11-01', startDate: '2027-03-13' }), null); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.ok(offerOn({ validUntil: '2026-11-01', startDate: '2027-03-14' })); // date-literal-ok: pure date arithmetic, nothing compares with today
});

test('direct-installments rule 3a — the fiche refuses a new plan within 3 months, with its reason', () => {
  const near = createHarness({ stay: { startDate: '2027-01-20', endDate: '2027-01-27' } }); // date-literal-ok: the harness clock is frozen (today 27/10/2026) → 3 months is 27/01/2027
  const payload = near.controller.planFor(near.reservationId);
  assert.equal(payload.eligible, true);
  assert.equal(payload.canCreate, false);
  assert.equal(payload.reason, 'Échéancier possible seulement à 3 mois ou plus de l’arrivée.');
});

test('direct-installments rule 3a — the fiche allows a new plan from exactly +3 months', async () => {
  const edge = createHarness({ stay: { startDate: '2027-01-27', endDate: '2027-02-03' } }); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.equal(edge.controller.planFor(edge.reservationId).canCreate, true);
  const created = await call(edge.controller.put, { params: { id: edge.reservationId }, body: { count: 3 } });
  assert.equal(created.status, 200);
  const day = createHarness({ stay: { startDate: '2027-01-26', endDate: '2027-02-02' } }); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.equal(day.controller.planFor(day.reservationId).canCreate, false, 'one day less');
  assert.equal((await call(day.controller.put, { params: { id: day.reservationId }, body: { count: 3 } })).status, 409);
});

test('direct-installments rule 3a — an existing plan stays editable inside the 3 months', async () => {
  const h = createHarness({ stay: { startDate: '2027-03-01', endDate: '2027-03-08' } }); // date-literal-ok: pure date arithmetic, nothing compares with today
  assert.equal((await call(h.controller.put, { params: { id: h.reservationId }, body: { count: 3 } })).status, 200);
  h.db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run('2026-12-20', '2026-12-27', h.reservationId); // date-literal-ok: pure date arithmetic, nothing compares with today
  const payload = h.controller.planFor(h.reservationId);
  assert.equal(payload.eligible, true);
  assert.equal(payload.reason, null);
  const resized = await call(h.controller.put, { params: { id: h.reservationId }, body: { count: 2 } });
  assert.equal(resized.status, 200, 'the count still follows direct-installments rule 2');
});

test('rule 16 — a printed 3-installment devis paid close to the arrival keeps its plan: the 3-month rule is for the offer only', () => {
  const printed = ['2026-12-20', '2027-01-10', '2027-02-01']; // date-literal-ok: pure date arithmetic
  assert.equal(countAtConversion({ printedDates: printed, startDate: '2027-02-05', today: '2026-12-14' }), 3);
  assert.equal(countAtConversion({ printedDates: ['2026-12-01', '2026-12-10', '2026-12-20'], startDate: '2027-01-10', today: '2026-12-14' }), 3, 'redrawn from today, still 3 with 27 days'); // date-literal-ok: pure date arithmetic, nothing compares with today
});
