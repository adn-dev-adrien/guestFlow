// specs/guest-app/guest-app-bath-session-access.md rule 19 (and rule 18 for the on-site bucket) — « Prolonger d'une heure »: offered only when the hour right after the
// session is free and the resource still open, until 15 minutes before the end, priced by the engine's own quote and filed under « En fin de séance »; repeatable.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createSessionAccess } = require('../sessionAccess');

const newBath = () => fx.newResource({ hourlyEveningStart: '20:00' });
const board = fx.newOption();
const access = createSessionAccess({
  db: fx.db, offer: fx.offer, bookings: () => fx.bookings, visits: () => fx.visits,
});
// Europe/Paris in November is UTC+1: 10:30 here is 09:30Z.
const at = (clock) => new Date(`${fx.DAY}T${String(Number(clock.slice(0, 2)) - 1).padStart(2, '0')}${clock.slice(2)}:00Z`);
const book = (bath, start, minutes, ref) => {
  const made = fx.bookCovered({
    resourceId: bath, start, minutes, ref, card: false,
  });
  assert.equal(made.answer.ok, true, JSON.stringify(made.answer));
  return made.answer.bookingId;
};
const endOf = (id) => fx.db.prepare('SELECT endTime FROM resource_bookings WHERE id = ?').get(id).endTime;

test('rule 19: the hour after the session, free and inside the opening hours, is offered at the engine’s price of a following hour', () => {
  const id = book(newBath(), '10:00', 120, 'EXT-1');
  const quoted = access.extendQuote({ bookingId: id, now: at('10:30') });
  assert.deepEqual([quoted.ok, quoted.endTime, quoted.minutes, quoted.totalCents], [true, '13:00', 60, 4500], 'the third hour of a day session: the following-hour rate');
  assert.equal(endOf(id), '12:00', 'a quote writes nothing');
  assert.equal(quoted.vatRate, 20, 'the quote names the VAT the hour is billed with, for the payment link');
});

test('rule 19: the next hour taken by another booking is refused, and so is a session already at the closing hour', () => {
  const room = newBath();
  const id = book(room, '14:00', 60, 'EXT-2');
  book(room, '15:00', 60, 'EXT-3');
  assert.deepEqual(access.extendQuote({ bookingId: id, now: at('14:10') }).code, 'NEXT_HOUR_TAKEN');
  const late = book(room, '21:00', 60, 'EXT-4');
  assert.deepEqual(access.extendQuote({ bookingId: late, now: at('21:10') }).code, 'CLOSED');
});

test('rule 19 (Q2): offered until 15 minutes before the end, then « trop tard »; once over, the session has ended', () => {
  const id = book(newBath(), '16:00', 60, 'EXT-5');
  assert.equal(access.extendQuote({ bookingId: id, now: at('16:45') }).ok, true, 'exactly 15 minutes before the end is still in time');
  assert.equal(access.extendQuote({ bookingId: id, now: at('16:46') }).code, 'TOO_LATE');
  assert.equal(access.extendQuote({ bookingId: id, now: at('17:00') }).code, 'ENDED');
  assert.equal(access.extendQuote({ bookingId: 999999, now: at('16:46') }).code, 'NOT_FOUND');
});

test('rules 18, 19: extending moves the end, adds the priced hour to « En fin de séance » and can be repeated while the next hour is free', () => {
  const id = book(newBath(), '10:00', 60, 'EXT-6');
  const first = access.extend({ bookingId: id, now: at('10:20') });
  assert.deepEqual([first.ok, first.endTime], [true, '12:00']);
  assert.ok(first.totalCents > 0);
  assert.equal(endOf(id), '12:00');
  const second = access.extend({ bookingId: id, now: at('11:20') });
  assert.equal(second.ok, true);
  assert.equal(endOf(id), '13:00', 'an extended session can be extended again on the same terms');
  const lines = fx.db.prepare("SELECT source, totalCents, fulfilmentRef FROM standalone_sale_lines WHERE saleId = (SELECT CAST(substr(saleRef, 12) AS INTEGER) FROM resource_bookings WHERE id = ?) AND fulfilmentRef LIKE '%:extend:%'").all(id);
  assert.equal(lines.length, 2);
  assert.ok(lines.every((line) => line.source === 'visit-end' && line.totalCents > 0), 'each extension is a line of the end-of-session bucket');
});

test('rule 18: the options a guest orders are priced by the engine and join the same bucket, a card payment received on the document', () => {
  const id = book(newBath(), '10:00', 60, 'EXT-7');
  const priced = access.priceLines({ lines: [{ articleRef: `option:${board}`, quantity: 2 }] });
  assert.equal(priced.ok, true);
  assert.equal(priced.totalCents, fx.optionCents(board, 2));
  const added = access.addLines({
    bookingId: id, lines: [{ articleRef: `option:${board}`, quantity: 2 }], paid: { amountCents: priced.totalCents, paidAt: fx.DAY, source: 'payment-link:77' },
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  const line = fx.db.prepare("SELECT source, totalCents FROM standalone_sale_lines WHERE articleRef = ? ORDER BY id DESC LIMIT 1").get(`option:${board}`);
  assert.deepEqual([line.source, line.totalCents], ['visit-end', priced.totalCents]);
  assert.equal(access.addLines({ bookingId: 999999, lines: [] }).code, 'NOT_FOUND');
});

const billedOf = (id) => fx.db.prepare("SELECT COALESCE(SUM(totalCents), 0) AS cents FROM standalone_sale_lines WHERE saleId = (SELECT CAST(substr(saleRef, 12) AS INTEGER) FROM resource_bookings WHERE id = ?) AND cancelledAt IS NULL").get(id).cents;

test('rule 19: an extended booking that is moved is billed its full new duration ONCE — the extension hour is retired with the session line, never kept beside it', () => {
  const room = fx.newResource({ hourlyEveningStart: '19:00', closeTime: '24:00', slotDuration: 30 });
  const evening = (resourceId, start, minutes, ref) => {
    const quote = fx.offer.quote({
      resourceId, date: fx.DAY, start, coveredBand: 'evening', coveredMinutes: minutes,
    });
    const made = fx.offer.bookOutside({
      resourceId, date: fx.DAY, start, end: quote.endTime, customer: { name: 'Léa Martin', email: 'lea@example.test', phone: '0612345678' }, fulfilments: [{ role: 'session', ...quote.session.line }], lines: [], tenders: [], channel: 'mon-bain', terms: null, now: fx.NOW,
    });
    assert.equal(made.ok, true, `${ref} ${JSON.stringify(made)}`);
    return made.bookingId;
  };
  const id = evening(room, '19:00', 120, 'EXT-MOVE');
  assert.equal(access.extend({ bookingId: id, now: at('19:20') }).ok, true);
  assert.equal(endOf(id), '22:00');
  const reference = evening(fx.newResource({ hourlyEveningStart: '19:00', closeTime: '24:00', slotDuration: 30 }), '19:30', 180, 'EXT-MOVE-REF');
  const moved = fx.bookings.update(id, { startTime: '19:30', endTime: '22:30' });
  assert.equal(moved.ok, true, JSON.stringify(moved));
  assert.equal(billedOf(id), billedOf(reference), 'three hours billed once, as a session booked at 19:30–22:30 from the start');
});

test('rule 19: a refused sale or a slot clash inside the extension is an ANSWER (the booking untouched), never a throw the caller cannot catch', () => {
  const id = book(newBath(), '10:00', 60, 'EXT-REFUSED');
  const clash = Object.assign(new Error('UNIQUE constraint failed: resource_bookings'), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
  const stubbed = (sellGuest) => createSessionAccess({
    db: fx.db, offer: fx.offer, bookings: () => fx.bookings, visits: () => ({ sellGuest }),
  });
  const refused = stubbed(() => ({ error: 'Vente refusée', code: 'SALE_REFUSED' })).extend({ bookingId: id, now: at('10:20') });
  assert.deepEqual([refused.ok, refused.code], [false, 'SALE_REFUSED']);
  const taken = stubbed(() => { throw clash; }).extend({ bookingId: id, now: at('10:20') });
  assert.deepEqual([taken.ok, taken.code], [false, 'NEXT_HOUR_TAKEN']);
  assert.equal(endOf(id), '11:00');
});

test('rule 19: an extension asked from an end the booking no longer has is refused (EXTENSION_STALE) — a paid hour is never bought twice', () => {
  const id = book(newBath(), '10:00', 60, 'EXT-STALE');
  assert.equal(access.extend({ bookingId: id, now: at('10:20') }).ok, true);
  const stale = access.extend({ bookingId: id, fromEnd: '11:00', now: at('10:30') });
  assert.deepEqual([stale.ok, stale.code], [false, 'EXTENSION_STALE']);
  assert.equal(endOf(id), '12:00');
  assert.equal(access.extend({ bookingId: id, fromEnd: '12:00', now: at('10:30') }).ok, true, 'asked from the real end, it goes through');
});

test('rules 1, 10: a no-show booking is no session, and the session carries its arrival (« En cours »)', () => {
  const id = book(newBath(), '10:00', 60, 'EXT-NOSHOW');
  assert.equal(access.sessionOf(id).arrivedAt, null);
  fx.db.prepare("UPDATE resource_bookings SET arrivedAt = '2099-01-01T10:00:00Z' WHERE id = ?").run(id); // date-literal-ok — a stored marker the code copies, never compares
  assert.equal(access.sessionOf(id).arrivedAt, '2099-01-01T10:00:00Z');
  assert.ok(access.sessionsAround({ from: fx.DAY, to: fx.DAY }).some((s) => s.bookingId === id));
  fx.db.prepare("UPDATE resource_bookings SET noShowAt = '2099-01-01T11:00:00Z' WHERE id = ?").run(id); // date-literal-ok — a stored marker the code copies, never compares
  assert.equal(access.sessionOf(id), null);
  assert.ok(!access.sessionsAround({ from: fx.DAY, to: fx.DAY }).some((s) => s.bookingId === id));
});
