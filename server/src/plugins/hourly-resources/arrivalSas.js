/**
 * The state of an outside visit's mini SAS, as the stay's SAS states it (specs/resources/outside-booking-fiche-page.md rules 15-17).
 *
 * `arrivalSasDone` rides every booking payload (the visit is arrived: the card draws its green check). `arrivalSasLock`
 * (`null | 'done' | 'past' | 'future'`) rides the RECEPTION payload only — the day window of the stay SAS (`sasEditWindow`),
 * `done` winning over the date reasons — an administrator is never locked, so the field is absent from his payload.
 * The screen compares no date: it renders this answer.
 */
const sdk = require('../sdk');

/** Why the reception cannot open this visit's mini SAS now; `null` when it can. An absent client closes the visit (`done`). */
function lockOf(booking, now = new Date()) {
  if (booking.noShowAt) return 'done';
  return sdk.coreModule('sasEditWindow').sasLockReason({
    stay: { startDate: booking.date, endDate: booking.date }, side: 'arrival', doneAt: booking.arrivedAt || null, now,
  });
}

// What the reception is told when the mini SAS is closed to it (same words as the planning card's tooltip, client/src/constants/receptionSasLock.js).
const LOCK_MESSAGES = Object.freeze({
  done: 'Accueil déjà fait — modification réservée à l’administrateur',
  past: 'Séance passée — seules les séances du jour sont modifiables',
  future: 'Séance à venir — modifiable le jour de la séance',
});
const sasLockMessage = (reason) => LOCK_MESSAGES[reason] || LOCK_MESSAGES.past;

/** `{ arrivalSasDone }` for everyone, plus `arrivalSasLock` for a reception-only caller. */
function arrivalSasOf(booking, reception, now = new Date()) {
  const out = { arrivalSasDone: Boolean(booking.arrivedAt) };
  if (reception) out.arrivalSasLock = lockOf(booking, now);
  return out;
}

module.exports = { lockOf, arrivalSasOf, sasLockMessage };
