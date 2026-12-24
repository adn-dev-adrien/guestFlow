/**
 * What the guest app of an outside bath session (« Mon bain », specs/guest-app/guest-app-bath-session-access.md) may ask of the booking, declared as optional members
 * of `ctx.resourceBookingOffer` and handed out through `ctx.core.resourceBookingOffer()`:
 *
 *   sessionOf(bookingId) → { bookingId, resourceId, resourceName, date, start, end, people, firstName, clientEmail, ignitionDoneAt } | null   a live outside booking (no stay)
 *   sessionsAround({ from, to }) → the same, for the outside bookings whose day is in [from, to]
 *   priceLines({ lines: [{ articleRef, quantity }], bookingId? }) → { ok, totalCents, lines: [{ articleRef, label, quantity, totalCents }] } | { ok: false, code, message }   the engine's price, nothing written
 *   addLines({ bookingId, lines, paid?, history?, now? }) → { ok, saleId } | refusal   the lines join the booking's document under « En fin de séance » (rule 18)
 *   extendQuote({ bookingId, now? }) → { ok: true, minutes: 60, endTime, totalCents, label } | { ok: false, code: 'NEXT_HOUR_TAKEN' | 'CLOSED' | 'ENDED' | 'TOO_LATE' | 'NOT_FOUND' | 'PRICE_UNAVAILABLE', message }   rule 19
 *   extendQuote({ session: { resourceId, date, start, end }, now? }) → the same for a fictitious session (the demo of « Mon bain », specs/guest-app/guest-app-demo-mode.md rule 30): no booking id, only the hour after it is judged on the real planning
 *   extend({ bookingId, paid?, now? }) → { ok: true, endTime, totalCents, saleId } | refusal   the booking ends an hour later and the priced hour joins « En fin de séance »
 *
 * `paid` is `{ amountCents, paidAt, source, paymentLinkId? }`: a card payment of those lines the guest already made.
 */

const sdk = require('../sdk');
const { toMinutes } = require('./hourlyPricing');
const { sessionRefOf } = require('./visitModel');
const { isPlaceholderName } = require('./clientNames');
const { momentOfSession } = require('./momentClock');
const { absenceRefuses, toAbsenceRanges, toAbsMinutes } = require('./availability');

const { wallClockToDate } = sdk.coreModule('stayWindow');

const MINUTES_BEFORE_END = 15;
const EXTENSION_MINUTES = 60;
const refuse = (code, message) => ({ ok: false, code, message });
const timeOf = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const MESSAGES = Object.freeze({
  NEXT_HOUR_TAKEN: 'L’heure suivante est déjà réservée.',
  CLOSED: 'La ressource ferme à la fin de cette séance.',
  ENDED: 'La séance est terminée.',
  TOO_LATE: 'Il est trop tard pour prolonger.',
  EXTENSION_STALE: 'La fin de la séance a changé depuis la demande.',
  NOT_FOUND: 'Séance introuvable.',
  PRICE_UNAVAILABLE: 'Prix indisponible.',
});
const fail = (code) => refuse(code, MESSAGES[code]);

function createSessionAccess({
  db, offer, bookings, visits, standaloneSale = () => sdk.coreModule('standaloneSale'), now = () => new Date(),
}) {
  const clockOf = (at) => (at instanceof Date ? at : now());
  const absenceModel = sdk.models.absences(db);

  // specs/pricing/hourly-absences.md rule 7 — the added hour, on a bath already hot: the overlap alone is asked.
  const hourInAbsence = (date, from, to) => absenceRefuses({
    ranges: toAbsenceRanges(absenceModel.blockingRanges({ from: date, to: date })), start: toAbsMinutes(date, from), end: toAbsMinutes(date, to),
  });

  const SELECT = `SELECT b.id, b.resourceId, b.date, b.startTime, b.endTime, b.people, c.firstName AS clientFirstName, c.lastName AS clientLastName, b.ignitionDoneAt, b.arrivedAt, b.saleRef, r.name AS resourceName, c.email AS clientEmail, c.emailLanguage AS clientLanguage
    FROM resource_bookings b JOIN read_resources r ON r.id = b.resourceId LEFT JOIN read_clients c ON c.id = b.clientId`;

  // A client with no first name is greeted by its last name; a stored placeholder (clientNames.isPlaceholderName) greets nobody.
  const greetingNameOf = (row) => {
    const first = String(row.clientFirstName || '').trim();
    const last = String(row.clientLastName || '').trim();
    return first || (isPlaceholderName(last) ? '' : last);
  };
  const view = (row) => ({
    bookingId: Number(row.id),
    resourceId: Number(row.resourceId),
    resourceName: row.resourceName,
    date: row.date,
    start: row.startTime,
    end: row.endTime,
    people: row.people === null || row.people === undefined ? null : Number(row.people),
    firstName: greetingNameOf(row),
    clientEmail: row.clientEmail ? String(row.clientEmail).trim() : '',
    language: row.clientLanguage === 'en' ? 'en' : 'fr',
    ignitionDoneAt: row.ignitionDoneAt || null,
    arrivedAt: row.arrivedAt || null,
  });

  function sessionOf(bookingId) {
    const row = db.prepare(`${SELECT} WHERE b.id = ? AND b.reservationId IS NULL AND b.noShowAt IS NULL`).get(Number(bookingId));
    return row ? view(row) : null;
  }

  function sessionsAround({ from, to }) {
    return db.prepare(`${SELECT} WHERE b.reservationId IS NULL AND b.noShowAt IS NULL AND b.date >= ? AND b.date <= ? ORDER BY b.date, b.startTime, b.id`)
      .all(String(from), String(to)).map(view);
  }

  // `bookingId` (SDK 2.83.0, specs/options/option-day-evening-prices.md rule 5): the lines are priced at the moment of that session.
  function priceLines({ lines, bookingId = null }) {
    const booking = bookingId ? db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(Number(bookingId)) : null;
    const resource = booking ? db.prepare('SELECT * FROM read_resources WHERE id = ?').get(booking.resourceId) : null;
    const moment = resource ? momentOfSession(resource, { date: booking.date, time: booking.startTime, weekendWindow: booking.weekendWindow }) : null;
    const answer = standaloneSale().quote({ lines: moment ? lines.map((line) => ({ ...line, moment })) : lines });
    if (answer.status !== 200) return refuse('PRICE_UNAVAILABLE', answer.body && answer.body.error ? answer.body.error : MESSAGES.PRICE_UNAVAILABLE);
    if (answer.refusals.length) return { ...refuse(answer.refusals[0].code, answer.refusals[0].message), articleRef: answer.refusals[0].articleRef || null };
    const document = answer.document;
    return {
      ok: true,
      totalCents: document.lines.reduce((sum, line) => sum + (Number(line.totalCents) || 0), 0),
      lines: document.lines.map((line) => ({
        articleRef: line.articleKey || line.articleRef, label: line.label, quantity: line.quantity, totalCents: Number(line.totalCents) || 0, vatRate: Number(line.vatRate) || 0,
      })),
    };
  }

  function addLines({
    bookingId, lines, paid = null, history = null,
  }) {
    const found = sessionOf(bookingId);
    if (!found) return fail('NOT_FOUND');
    const row = db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(Number(bookingId));
    const sold = visits().sellGuest(row, {
      lines, paid, history, actor: 'guest',
    });
    return sold.error ? refuse(sold.code || 'SALE_REFUSED', sold.error) : sold;
  }

  function extendQuote({
    bookingId, session = null, atPayment = false, now: at,
  } = {}) {
    const found = session ? { bookingId: null, ...session } : sessionOf(bookingId);
    if (!found) return fail('NOT_FOUND');
    const clock = clockOf(at);
    const endsAt = wallClockToDate(found.date, found.end);
    if (!endsAt || clock >= endsAt) return fail('ENDED');
    if (clock.getTime() > endsAt.getTime() - MINUTES_BEFORE_END * 60 * 1000) return fail('TOO_LATE');
    const resource = db.prepare('SELECT * FROM read_resources WHERE id = ?').get(found.resourceId);
    if (!resource) return fail('NOT_FOUND');
    const newEnd = toMinutes(found.end) + EXTENSION_MINUTES;
    if (newEnd > toMinutes(resource.closeTime || '24:00') || newEnd > 24 * 60) return fail('CLOSED');
    // A fictitious session holds no place on the planning: only the hour after it is judged, against the real bookings (its own hours may coincide with a real one).
    // The turnover counts on the right side only — a real booking ending at the fictitious end, or a few minutes before it, does not take the hour after it.
    const turnover = Math.max(0, Number(resource.turnoverMinutes) || 0);
    const hourAfter = () => (bookings().countConflicts(resource.id, found.date, found.end, timeOf(newEnd + turnover), 0, null) >= resource.quantity ? { status: 409 } : null);
    const taken = session ? hourAfter() : bookings().checkBookable({
      resource, date: found.date, startTime: found.start, endTime: timeOf(newEnd), excludeId: found.bookingId, storedDate: found.date, storedTimes: { startTime: found.start, endTime: found.end },
    });
    // Rule 11 — an hour already paid for is never refused by an absence; rule 9 — it reads as taken.
    if (!taken && !atPayment && hourInAbsence(found.date, found.end, timeOf(newEnd))) return fail('NEXT_HOUR_TAKEN');
    if (taken) return refuse(taken.status === 409 ? 'NEXT_HOUR_TAKEN' : 'CLOSED', taken.status === 409 ? MESSAGES.NEXT_HOUR_TAKEN : taken.error);
    const eveningStart = resource.hourlyEveningStart ? toMinutes(resource.hourlyEveningStart) : null;
    const quoted = offer.quote({
      resourceId: found.resourceId,
      date: found.date,
      start: found.start,
      coveredBand: eveningStart !== null && toMinutes(found.start) >= eveningStart ? 'evening' : 'day',
      coveredMinutes: toMinutes(found.end) - toMinutes(found.start),
      coveredPeriod: null,
      extraMinutes: EXTENSION_MINUTES,
      judgeHeat: false,
      now: clock,
    });
    if (!quoted.ok || !quoted.extra) return quoted.ok ? fail('PRICE_UNAVAILABLE') : quoted;
    return {
      ok: true, minutes: EXTENSION_MINUTES, endTime: timeOf(newEnd), totalCents: quoted.extra.totalCents, line: quoted.extra.line, label: 'Prolongation d’une heure', vatRate: Number(bookings().vatFor({ reservationId: null, date: found.date }).rate) || 0,
    };
  }

  /**
   * `fromEnd` — the end the hour was asked from (a card extension remembers it): when the booking's end has moved since, nothing is extended again and the refusal `EXTENSION_STALE` is answered.
   * Every refusal is an answer, never a throw: the transaction is rolled back and the caller withdraws or refunds its order.
   */
  function extend({
    bookingId, paid = null, fromEnd = null, now: at,
  } = {}) {
    const clock = clockOf(at);
    const found = sessionOf(bookingId);
    if (found && fromEnd && found.end !== fromEnd) return fail('EXTENSION_STALE');
    const quoted = extendQuote({ bookingId, atPayment: Boolean(paid), now: clock });
    if (!quoted.ok) return quoted;
    const row = db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(Number(bookingId));
    let out = null;
    try {
      db.transaction(() => {
        const sold = visits().sellGuest(row, {
          fulfilments: [{ ...quoted.line, label: quoted.label, fulfilmentRef: `${sessionRefOf(bookingId)}:extend:${quoted.endTime}` }],
          paid,
          actor: 'guest',
          history: `Séance prolongée d’une heure par le client : ${found.start}–${found.end} → ${found.start}–${quoted.endTime}`,
        });
        if (sold.error) { out = refuse(sold.code || 'SALE_REFUSED', sold.error); throw Object.assign(new Error('refused'), { refusal: out }); }
        db.prepare("UPDATE resource_bookings SET endTime = ?, updatedAt = datetime('now') WHERE id = ?").run(quoted.endTime, Number(bookingId));
        out = {
          ok: true, endTime: quoted.endTime, totalCents: quoted.totalCents, saleId: sold.saleId,
        };
      })();
    } catch (err) {
      if (err && err.refusal) return err.refusal;
      if (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') return fail('NEXT_HOUR_TAKEN');
      throw err;
    }
    return out;
  }

  return {
    sessionOf, sessionsAround, priceLines, addLines, extendQuote, extend,
  };
}

module.exports = { createSessionAccess, MINUTES_BEFORE_END };
