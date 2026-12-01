/**
 * The state of an outside visit's departure SAS, as the stay's departure SAS states it (specs/resources/outside-booking-fiche-page.md rules 39-40).
 *
 * `departureSasDone` rides every booking payload (the visit has left: the card reads « Parti »). `departureSasLock` (`null | 'done' | 'past' | 'future'`) rides the RECEPTION payload only —
 * the day window of the stay SAS (`sasEditWindow`, side `departure`), `done` winning over the date reasons; an administrator is never locked. `departureDue` is the reminder: the visit
 * is arrived, not departed, not absent, and the session's end time has passed on the server clock (Europe/Paris) — the screen compares no date.
 */
const sdk = require('../sdk');

const PARIS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const nowInParis = (now) => {
  const parts = Object.fromEntries(PARIS.formatToParts(now).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};

const addDay = (iso) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** Has the session's end time passed? A session ending at or before its start ends the next day. */
function endPassed(booking, now = new Date()) {
  if (!booking.date || !booking.endTime) return false;
  const endDate = booking.startTime && booking.endTime <= booking.startTime ? addDay(booking.date) : booking.date;
  return `${endDate} ${booking.endTime}` <= nowInParis(now);
}

const departureDue = (booking, now = new Date()) => Boolean(booking.arrivedAt) && !booking.departedAt && !booking.noShowAt && endPassed(booking, now);

/** Why the reception cannot open this visit's departure SAS now; `null` when it can. */
function lockOf(booking, now = new Date()) {
  if (booking.noShowAt) return 'done';
  return sdk.coreModule('sasEditWindow').sasLockReason({
    stay: { startDate: booking.date, endDate: booking.date }, side: 'departure', doneAt: booking.departedAt || null, now,
  });
}

const LOCK_MESSAGES = Object.freeze({
  done: 'Départ déjà fait — modification réservée à l’administrateur',
  past: 'Séance passée — seules les séances du jour sont modifiables',
  future: 'Séance à venir — modifiable le jour de la séance',
});
const departureLockMessage = (reason) => LOCK_MESSAGES[reason] || LOCK_MESSAGES.past;

/** `{ departureSasDone, departureDue }` for everyone, plus `departureSasLock` for a reception-only caller. */
function departureSasOf(booking, reception, now = new Date()) {
  const out = { departureSasDone: Boolean(booking.departedAt), departureDue: departureDue(booking, now) };
  if (reception) out.departureSasLock = lockOf(booking, now);
  return out;
}

module.exports = {
  endPassed, departureDue, lockOf, departureLockMessage, departureSasOf,
};
