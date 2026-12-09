// specs/payments/fiche-payment-coverage.md rules 4-6, 9-11 — what GET /api/resource-bookings/:id/fiche and the draft preview answer for the summary: the coverage of each priced line, the
// payments that paid them, a payment taken on the booking before its sale document existed, and no coverage at all for a draft.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');

const { DAY } = f;
const optionRef = (id) => `option:${id}`;
const fiche = async (id) => (await f.callPage('getFiche', { id })).body.fiche;
const sale = (id, body) => f.callPage('writeSale', { id, body });

test('rules 4, 9 — a session paid whole by card: every line paid, one payment listing every line', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] })).code, 200);
  const before = (await fiche(id)).summary;
  assert.equal((await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(before.totalCents), shortfall: null } })).code, 200);
  const { summary } = await fiche(id);
  assert.deepEqual([summary.session.coverage.state, summary.options[0].coverage.state], ['paid', 'paid']);
  assert.deepEqual(summary.session.coverage.payments.map((p) => [p.label, p.paidAt]), [['CB', DAY]]);
  assert.equal(summary.payments.length, 1);
  assert.deepEqual(summary.payments[0].lineIds, [summary.session.lineId, summary.options[0].lineId]);
  assert.equal(summary.payments[0].amountCents, summary.totalCents);
});

test('rule 4 — a payment short of the document keeps its shortfall due: the line it reached is partial, the next is none', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1 }] })).code, 200);
  assert.equal((await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.cash(2000), shortfall: { kind: 'due' } } })).code, 200);
  const { summary } = await fiche(id);
  assert.deepEqual([summary.session.coverage.state, summary.session.coverage.settledCents, summary.session.coverage.totalCents], ['partial', 2000, 5000]);
  assert.equal(summary.options[0].coverage.state, 'none');
  assert.deepEqual(summary.options[0].coverage.payments, []);
  assert.deepEqual(summary.payments.map((p) => [p.label, p.amountCents]), [['Espèces', 2000]]);
});

test('rule 6 — a payment taken on the booking before its document existed is the entry « booking », on the session line', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book();
  assert.equal(f.bookings.recordPayment(id, { tenders: f.card(5000), paidAt: DAY }).ok, true);
  const { summary, booking } = await fiche(id);
  assert.equal(booking.payment.onTheBooks, true);
  const { coverage } = summary.session;
  assert.deepEqual(coverage, {
    lineId: coverage.lineId, state: 'paid', settledCents: 5000, totalCents: 5000, payments: [{ paymentKey: 'booking', label: 'CB', paidAt: DAY, amountCents: 5000 }],
  });
  assert.deepEqual(summary.payments, [{
    paymentKey: 'booking', label: 'CB', paidAt: DAY, amountCents: 5000, lineIds: [coverage.lineId],
  }]);
});

test('rule 4 — an unpaid session: every line is « none », no payment', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  const { summary } = await fiche(id);
  assert.equal(summary.session.coverage.state, 'none');
  assert.deepEqual(summary.payments, []);
});

test('rule 4 — an offered option is « offered », never paid, whoever paid the rest', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await sale(id, { options: [{ articleRef: optionRef(f.beer), quantity: 1, offered: true }] })).code, 200);
  const { summary } = await fiche(id);
  assert.equal(summary.options[0].coverage.state, 'offered');
});

test('rule 11 — the preview of a draft answers no coverage and no payment, even for a stored booking that is paid', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.bookWithDrinks();
  assert.equal((await f.callPage('pay', { id, body: { paidAt: DAY, tenders: f.card(5000), shortfall: null } })).code, 200);
  const row = f.row(id);
  const out = f.callHourly('preview', {
    body: {
      bookingId: id, resourceId: row.resourceId, date: row.date, startTime: row.startTime, endTime: row.endTime, options: [{ articleRef: optionRef(f.beer), quantity: 1 }],
    },
  }).body;
  assert.equal(out.summary.session.coverage, null);
  assert.deepEqual(out.summary.payments, []);
  assert.ok(out.summary.buckets.flatMap((b) => b.lines).every((l) => l.coverage === null));
});
