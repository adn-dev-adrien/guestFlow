/**
 * « Signaler mon arrivée » (specs/guest-app/guest-app-arrival-signal.md): the guest's one tap on the arrival day, and what the staff reads of it.
 *
 *   POST /public/v1/guest/arrival-signal                       → { sentAt, sentLabel } (+ `demo: true`)  409 SIGNAL_CLOSED | ARRIVAL_DONE; a second call answers the first instant (rule 7)
 *   GET  /api/guest-app/reservations/:id/arrival-signal        → { signal: { at, line, chip } | null }  the fiche's line (rule 15)
 *   GET  /api/guest-app/resource-bookings/:id/arrival-signal   → the same for the « Passage » fiche
 *   GET  /api/guest-app/arrival-signals/pending                → { signals: [{ reservationId | resourceBookingId, chip }] }  the planning's chips: signalled, arrival not validated yet
 *
 * The server judges the window and writes every word; `/me` and the « Ma séance » card carry `view` (rule 3). A demo session stores nothing and pushes nothing (rule 10).
 */

const sdk = require('../../sdk');
const arrivalSignal = require('../arrivalSignal');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');

const publicHttp = sdk.coreModule('publicHttp');
const change = () => sdk.coreModule('arrivalTimeChange');

const PENDING_SINCE_MS = 36 * 60 * 60 * 1000;

function buildArrivalSignalController({
  signals, arrivals, stays, lodgings, demoOrders, push, now, bookingOf, isSasLive,
}) {
  /** What the signal of this guest stands on, or null when there is nothing to signal (a visitor, an ended session, a stay that is not live). */
  function contextOf(guest) {
    if (guest.kind === 'session') {
      if (!['before', 'session'].includes(guest.mode)) return null;
      const { booking } = guest;
      const base = {
        kind: 'bath', id: booking.bookingId, booking, validated: Boolean(booking.arrivedAt),
      };
      if (guest.demo) return { ...base, demo: true, signalledAt: demoOrders().signalOf(guest.session.id) };
      const row = signals().ofBooking(booking.bookingId);
      return {
        ...base,
        window: arrivalSignal.sessionWindow({ date: booking.date, start: booking.start, sessionEnd: guest.window.sessionEnd }),
        signalledAt: row ? row.signalledAt : null,
      };
    }
    const { stay } = guest;
    if (!stay || !['stay', 'preArrival'].includes(guest.mode)) return null;
    if (stay.demo) {
      if (guest.mode !== 'preArrival') return null;
      return {
        kind: 'stay', demo: true, stay, planned: stay.checkInTime || stay.defaultCheckIn || '15:00', signalledAt: demoOrders().signalOf(guest.session.id),
      };
    }
    if (stay.kind !== 'reservation') return null;
    const marks = arrivals().marks(stay.id);
    if (!marks) return null;
    const planned = marks.checkInTime || stay.defaultCheckIn || '15:00';
    const row = signals().ofReservation(stay.id);
    return {
      kind: 'stay',
      id: stay.id,
      stay,
      planned,
      validated: marks.validated,
      window: arrivalSignal.stayWindow({ startDate: marks.startDate, checkInTime: planned }),
      signalledAt: row ? row.signalledAt : null,
    };
  }

  const stateOf = (ctx, at) => {
    if (ctx.demo) return ctx.signalledAt ? 'sent' : 'open';
    return arrivalSignal.stateOf({
      window: ctx.window, validated: ctx.validated, signalledAt: ctx.signalledAt, at,
    });
  };

  /** Rule 3 — the field of `/me` (a stay) or of « Ma séance » (a bath), or null outside the window. */
  function viewOf(guest, at, lang) {
    const ctx = contextOf(guest);
    if (!ctx) return null;
    return arrivalSignal.view({
      state: stateOf(ctx, at), signalledAt: ctx.signalledAt, planned: ctx.kind === 'stay' ? ctx.planned : null, lang,
    });
  }

  const lodgingNameOf = (stay) => change().stayName(stay.id, 'fr') || (lodgings().get(stay.propertyId) || {}).name || '';
  const personOf = (stay) => [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' ');

  /** Rules 11-14 — the staff's push, once the row is committed. Best effort: a failure never reaches the guest. */
  function notify(ctx, signalledAt) {
    Promise.resolve()
      .then(() => {
        const text = arrivalSignal.pushOf(ctx.kind === 'bath' ? {
          kind: 'bath', lodging: ctx.booking.resourceName, name: ctx.booking.firstName, signalledAt, start: ctx.booking.start, end: ctx.booking.end,
        } : {
          kind: 'stay', lodging: lodgingNameOf(ctx.stay), name: personOf(ctx.stay), signalledAt, planned: ctx.planned,
        });
        const url = arrivalSignal.pushUrl({ kind: ctx.kind, id: ctx.id, isSasLive });
        return push().sendToPref(arrivalSignal.PUSH_CHANNEL, { ...text, url });
      })
      .catch(() => {});
  }

  function send(req, res) {
    const { guest } = req;
    const at = now();
    const lang = languageOf(req, guest.stay);
    const ctx = contextOf(guest);
    if (!ctx) return fail(res, refusal(403, 'STAY_REQUIRED', 'stayRequired'));
    const answered = (signalledAt) => publicHttp.ok(res, { ...arrivalSignal.sentAnswer(signalledAt, lang), ...(ctx.demo ? { demo: true } : {}) });
    if (ctx.signalledAt) return answered(ctx.signalledAt);
    const state = stateOf(ctx, at);
    if (state === 'done') return fail(res, refusal(409, 'ARRIVAL_DONE', 'arrivalDone'));
    if (state !== 'open') return fail(res, refusal(409, 'SIGNAL_CLOSED', state === 'early' ? 'signalNotYet' : 'signalClosed'));
    if (ctx.demo) return answered(demoOrders().signal(guest.session.id, at));
    const { row, created } = signals().insertOnce(ctx.kind === 'bath' ? { resourceBookingId: ctx.id, now: at } : { reservationId: ctx.id, now: at });
    if (created) notify(ctx, row.signalledAt);
    return answered(row.signalledAt);
  }

  // ---------------------------------------------------------------- the staff's side (rule 15)
  const idOf = (req) => {
    const id = Number(req.params.id);
    return Number.isInteger(id) && id > 0 ? id : null;
  };
  const staffRead = (find) => (req, res) => {
    const id = idOf(req);
    if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
    const row = find(id);
    return res.json({ signal: row ? arrivalSignal.staffView(row.signalledAt) : null });
  };

  /** The chips of the planning cards: the signals of the last day and a half whose arrival is not validated yet. */
  function pending(req, res) {
    const since = new Date(now().getTime() - PENDING_SINCE_MS).toISOString();
    const list = signals().since(since).flatMap((row) => {
      const { chip } = arrivalSignal.staffView(row.signalledAt);
      if (row.reservationId !== null) {
        const marks = stays().arrivalMarks(row.reservationId);
        return marks && !marks.arrivalSasDoneAt && !marks.checkInDone ? [{ reservationId: row.reservationId, chip }] : [];
      }
      const booking = bookingOf(row.resourceBookingId);
      return booking && !booking.arrivedAt ? [{ resourceBookingId: row.resourceBookingId, chip }] : [];
    });
    return res.json({ signals: list });
  }

  return {
    send,
    viewOf,
    reservationRead: staffRead((id) => signals().ofReservation(id)),
    bookingRead: staffRead((id) => signals().ofBooking(id)),
    pending,
  };
}

module.exports = { buildArrivalSignalController };
