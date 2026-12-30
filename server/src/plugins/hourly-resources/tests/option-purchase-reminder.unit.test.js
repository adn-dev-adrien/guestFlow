// specs/options/option-purchase-reminder.md rules 5, 6 — the add-ons of the sessions booked outside a stay, whatever sold them.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const coreServices = require('../../sdk/coreServices');
const registry = require('../../sdk/registry');

const bath = fx.newResource();
const board = fx.newOption({ title: 'Planche apéro' });
const purchases = () => coreServices.optionPurchases({ from: fx.DAY, to: fx.DAY });
const linesOf = (bookingId) => purchases().filter((line) => line.key === bookingId);
const saleOf = (bookingId) => Number(fx.db.prepare('SELECT saleRef FROM resource_bookings WHERE id = ?').get(bookingId).saleRef.split(':')[1]);
const book = (start, extra = {}) => fx.bookCovered({ resourceId: bath, optionId: board, start, ...extra }).answer.bookingId;

test('a session sold with a gift voucher announces its board on the day of the session', () => {
  const id = book('10:00');
  assert.deepEqual(linesOf(id), [{
    source: 'hourly-resources', key: id, optionId: board, quantity: 1, date: fx.DAY, client: 'Léa Martin', place: 'Bain nordique', url: `/passages/${id}`,
  }]);
});

test('paid by card, the option counts the same', () => {
  const quote = fx.offer.quote({ resourceId: bath, date: fx.DAY, start: '13:00', coveredBand: 'day', coveredMinutes: 60, extraMinutes: 0 });
  const answer = fx.offer.bookOutside({
    resourceId: bath, date: fx.DAY, start: '13:00', end: quote.endTime, customer: { name: 'Paul Durand', email: 'paul@example.test', phone: '0612345678' },
    fulfilments: [{ role: 'session', ...quote.session.line }], lines: [{ articleRef: `option:${board}`, quantity: 3 }],
    tenders: [{ method: 'card', amountCents: quote.session.coveredCents + fx.optionCents(board, 3), source: 'payment-link:2' }], channel: 'mon-bain', now: fx.NOW,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(linesOf(answer.bookingId)[0].quantity, 3);
});

test('a no-show, a cancelled line, a cancelled sale and a line « non pris » are left out; outside the window too', () => {
  const noShow = book('15:00', { ref: 'BC-2' });
  const cancelled = book('17:00', { ref: 'BC-3' });
  const notTaken = book('19:00', { ref: 'BC-4' });
  fx.db.prepare("UPDATE resource_bookings SET noShowAt = '2026-11-16' WHERE id = ?").run(noShow); // date-literal-ok: the fixture's own clock
  fx.db.prepare("UPDATE standalone_sale_lines SET cancelledAt = 'x' WHERE saleId = ?").run(saleOf(cancelled));
  const line = fx.db.prepare('SELECT id FROM standalone_sale_lines WHERE saleId = ? AND articleRef = ?').get(saleOf(notTaken), `option:${board}`);
  fx.marks.mark({ bookingId: notTaken, lineRef: fx.sales.lineRef(line.id), label: 'Planche apéro', valueCents: 1400 });
  for (const id of [noShow, cancelled, notTaken]) assert.deepEqual(linesOf(id), []);

  const sold = book('21:00', { ref: 'BC-5', minutes: 60 });
  assert.equal(linesOf(sold).length, 1);
  fx.db.prepare("UPDATE standalone_sales SET status = 'cancelled' WHERE id = ?").run(saleOf(sold));
  assert.deepEqual(linesOf(sold), []);
  assert.deepEqual(coreServices.optionPurchases({ from: '2027-01-01', to: '2027-01-03' }), []); // date-literal-ok: an empty window
});

// specs/plugins/plugins-phase-1-sdk.md rule 72 — only the live plugins' sources are read.
test('plugin off: no session is announced', () => {
  assert.ok(purchases().length > 0);
  registry.configure({ isActive: () => false, allows: () => true });
  assert.deepEqual(purchases(), []);
});
