/**
 * Resource-driven planning cards model — per-session cards for the Planning page.
 * Spec: specs/resources/resource-hourly-scheduling.md §3.4.
 *
 * Returns a `{ 'YYYY-MM-DD': { items: [{ reservationId, resourceId, name, clientName, propertyName,
 * date, start, end, done }] } }` map for the requested `[from, to]` window.
 *
 * An hourly-scheduled resource (`resources.showsPlanningCard = 1`) carries its per-reservation sessions
 * on `reservation_resources.sessions` (JSON `[{ date, start, end, done, ignitionDone }]`). One card per
 * session whose `date` ∈ `[from, to]`. Mirrors `planningOptionCardsModel.js` (devis excluded — only real
 * reservations).
 *
 * A resource that takes hours to warm up (`resources.heatUpMinutes`) also produces an « allumage » card
 * on the day the operator must START it — specs/resources/resource-ignition-task.md. Only when that moment falls
 * on an EARLIER day: a 17:00 session with 8 h of heat-up is lit the same morning and needs no reminder,
 * a 09:00 one has to be lit the night before.
 *
 * The bookings made outside a stay (`resource_bookings`: the site, « Mon bain », the operator) count the
 * same way (specs/resources/resource-ignition-task.md rule 8): they carry their own ignition card (`bookingId`,
 * ticked on `resource_bookings.ignitionDoneAt`) and they are siblings for the « still hot » check, both ways.
 *
 * Both kinds of session come from `sessionList` and the ignition maths from `ignition` — the same two modules the
 * ignition push reads (specs/resources/resource-ignition-and-session-push.md rule 2), so card and push agree.
 */

const sdk = require('../sdk');
const { createEquipment } = require('./equipment');
const { createSessionList } = require('./sessionList');
const { ignitionMoment, stillHot } = require('./ignition');

const { formatTimeShort } = sdk.coreModule('dateFr');

function buildModel(database) {
  const sessionList = createSessionList(database);
  const reservationResourceColumns = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_resources)').all().map((c) => c.name); }
    catch { return []; }
  })();
  const HAS_SESSIONS = reservationResourceColumns.includes('sessions');
  const HAS_LINE_ID = reservationResourceColumns.includes('lineId');

  // Toggle one session's « préparé » flag, matched by (reservationId, resourceId, date, start).
  // `kind: 'ignition'` ticks the « démarrer » task instead of the session's own « préparé » — two
  // distinct gestures on the same session (specs/resources/resource-ignition-task.md §3 rule 6).
  function setSessionDone({ reservationId, resourceId, lineId, date, start, done, kind } = {}) {
    const field = kind === 'ignition' ? 'ignitionDone' : 'done';
    if (!HAS_SESSIONS) return { error: 'NO_COLUMN' };
    // Rule 85: with a `lineId` the tick lands on that line; without one, on the first line of the resource that holds the session.
    const byLine = HAS_LINE_ID && lineId != null;
    const rows = database.prepare(`SELECT ${HAS_LINE_ID ? 'lineId, ' : ''}sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?${byLine ? ' AND lineId = ?' : ''}${HAS_LINE_ID ? ' ORDER BY lineId' : ''}`)
      .all(...[Number(reservationId), Number(resourceId), ...(byLine ? [Number(lineId)] : [])]);
    if (rows.length === 0) return { error: 'NOT_FOUND' };
    const wantStart = formatTimeShort(start) || String(start || '');
    for (const row of rows) {
      let list;
      try { list = JSON.parse(row.sessions || '[]'); } catch { list = []; }
      if (!Array.isArray(list)) list = [];
      let matched = false;
      const next = list.map((s) => {
        if (!matched && String(s?.date || '') === String(date) && (formatTimeShort(s?.start) || String(s?.start || '')) === wantStart) {
          matched = true;
          return { ...s, [field]: Boolean(done) };
        }
        return s;
      });
      if (!matched) continue;
      database.prepare(`UPDATE reservation_resources SET sessions = ? WHERE ${row.lineId != null ? 'lineId = ?' : 'reservationId = ? AND resourceId = ?'}`)
        .run(JSON.stringify(next), ...(row.lineId != null ? [row.lineId] : [Number(reservationId), Number(resourceId)]));
      return { ok: true, done: Boolean(done) };
    }
    return { error: 'SESSION_NOT_FOUND' };
  }

  // Tick the « démarrer » task of an outside booking (`resource_bookings.ignitionDoneAt`, NULL = not done).
  function setBookingIgnitionDone({ bookingId, done } = {}) {
    let cols;
    try { cols = database.prepare('PRAGMA table_info(resource_bookings)').all().map((c) => c.name); } catch { cols = []; }
    if (!cols.includes('ignitionDoneAt')) return { error: 'NO_COLUMN' };
    const info = database.prepare('UPDATE resource_bookings SET ignitionDoneAt = ? WHERE id = ?')
      .run(done ? new Date().toISOString() : null, Number(bookingId));
    if (info.changes === 0) return { error: 'NOT_FOUND' };
    return { ok: true, done: Boolean(done) };
  }

  const equipmentRules = createEquipment({ db: database });
  const equipmentLabelOf = (session) => {
    const found = session.equipmentArticleRef ? equipmentRules.of({ equipmentArticleRef: session.equipmentArticleRef }) : null;
    return found ? found.label : null;
  };

  return {
    cardsInRange({ from, to } = {}) {
      const lo = String(from || '');
      const hi = String(to || '');
      const sessions = sessionList.all();
      // Every session of a given resource, whoever booked it: the retention check has to see the
      // other guests' uses too (specs/resources/resource-ignition-task.md §3 rule 3).
      const sessionsByResource = new Map();
      sessions.forEach((s) => {
        const key = Number(s.resourceId);
        if (!sessionsByResource.has(key)) sessionsByResource.set(key, []);
        sessionsByResource.get(key).push(s);
      });
      const result = {};
      const push = (date, item) => {
        if (lo && date < lo) return;
        if (hi && date > hi) return;
        if (!result[date]) result[date] = { items: [] };
        result[date].items.push(item);
      };
      for (const s of sessions) {
        const base = {
          reservationId: s.reservationId,
          ...(s.source === 'outside' ? { bookingId: s.bookingId } : {}),
          resourceId: s.resourceId,
          lineId: s.lineId,
          name: s.resourceName,
          clientName: s.client,
          propertyName: s.place,
        };
        if (s.source === 'stay') {
          // Rule 22 — the equipment of a hosted session is the count typed on it.
          const equipmentName = equipmentLabelOf(s);
          push(s.date, {
            ...base, kind: 'session', date: s.date, start: s.start, end: s.end, done: s.done, ...(equipmentName && s.equipment > 0 ? { equipment: { label: equipmentName, count: s.equipment } } : {}),
          });
        }
        const ignition = ignitionMoment(s, s.heatUpMinutes);
        if (!ignition) continue;
        if (stillHot({ session: s, siblings: sessionsByResource.get(Number(s.resourceId)) || [], heatRetentionMinutes: s.heatRetentionMinutes })) continue;
        push(ignition.date, {
          ...base,
          kind: 'ignition',
          // The card is addressed by the SESSION it prepares — that is where its checkbox lives.
          date: s.date,
          start: s.start,
          cardDate: ignition.date,
          time: ignition.time,
          ignitionAt: ignition.at,
          dayOffset: ignition.dayOffset,
          sessionDate: s.date,
          sessionStart: s.start,
          done: s.ignitionDone,
        });
      }
      for (const date of Object.keys(result)) {
        result[date].items.sort((a, b) =>
          ((a.time || a.start) || '').localeCompare((b.time || b.start) || '')
          || (a.name || '').localeCompare(b.name || '', 'fr')
          || a.clientName.localeCompare(b.clientName, 'fr')
          || (a.reservationId || 0) - (b.reservationId || 0)
          || (a.bookingId || 0) - (b.bookingId || 0));
      }
      return result;
    },

    setSessionDone,
    setBookingIgnitionDone,
  };
}

/**
 * The chip of an outside booking's planning card (specs/sas/outside-booking-sas.md rule 22), the server's answer the card renders:
 *   « Absent »            the client did not come (rule 27)
 *   « Payé »              nothing left to collect
 *   « Reste 13,00 € »     the visit was opened and left a reste (warning)
 *   « À encaisser »       not opened yet, money still due
 * The amounts are SETTLEMENT's (`booking.visit`, a booking whose money is on a document) or the booking's own (`paid`, `totalPrice`, rule 34).
 */
function bookingCardState(booking) {
  const euros = sdk.coreModule('money').eurosWithSpaces;
  if (booking.noShowAt) return { state: 'absent', label: 'Absent', remainingCents: 0 };
  if (booking.visit) {
    const { remainingCents } = booking.visit;
    if (remainingCents <= 0) return { state: 'paid', label: 'Payé', remainingCents: 0 };
    if (booking.arrivedAt) return { state: 'remaining', label: `Reste ${euros(remainingCents)}`, remainingCents };
    return { state: 'toCollect', label: 'À encaisser', remainingCents };
  }
  if (booking.paid) return { state: 'paid', label: 'Payé', remainingCents: 0 };
  return { state: 'toCollect', label: 'À encaisser', remainingCents: sdk.coreModule('money').toCents(booking.totalPrice) };
}

module.exports = { buildModel, bookingCardState };
