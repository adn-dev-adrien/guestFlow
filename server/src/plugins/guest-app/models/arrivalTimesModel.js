/**
 * `guest_arrival_times`, `guest_bath_shifts` and `guest_arrival_saves` (specs/guest-app/guest-app-arrival-time.md §5): the guest's answer, kept with the `startDate` it was given for (a
 * stay whose dates moved asks again, edge case), and the first stored start of every bath session the guest moved while it was heating (specs/guest-app/guest-bath-session-move.md rule 3).
 */

function createArrivalTimesModel(db) {
  return {
    /** The answer, only while it still counts: the stay's dates are the ones it was given for. */
    answerOf(reservationId, startDate, endDate = null) {
      const row = db.prepare('SELECT * FROM guest_arrival_times WHERE reservationId = ?').get(Number(reservationId));
      return row && row.startDate === startDate && (!row.endDate || !endDate || row.endDate === endDate) ? row : null;
    },

    /** Rule 22 — the answer keeps both hours and both dates: a stay whose dates moved asks again. */
    record(reservationId, { startDate, endDate = null, time, checkOutTime = null, now }) {
      db.prepare(`INSERT INTO guest_arrival_times (reservationId, startDate, endDate, time, checkOutTime, answeredAt) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(reservationId) DO UPDATE SET startDate = excluded.startDate, endDate = excluded.endDate, time = excluded.time, checkOutTime = excluded.checkOutTime, answeredAt = excluded.answeredAt`)
        .run(Number(reservationId), startDate, endDate, time, checkOutTime, now.toISOString());
    },

    /** The answer a session already got under this `Idempotency-Key` for a change that is no order (a free or note save): a lost answer is replayed, never re-judged. */
    savedAnswer(sessionId, key) {
      const row = db.prepare('SELECT answerJson FROM guest_arrival_saves WHERE sessionId = ? AND clientKey = ?').get(Number(sessionId), String(key));
      return row ? JSON.parse(row.answerJson) : null;
    },

    saveAnswer(sessionId, key, answer, now) {
      db.prepare('INSERT OR IGNORE INTO guest_arrival_saves (sessionId, clientKey, answerJson, createdAt) VALUES (?, ?, ?, ?)')
        .run(Number(sessionId), String(key), JSON.stringify(answer), now.toISOString());
    },

    /** The stay's marks that decide the card: the arrival validated, and the dates the fiche holds. */
    marks(reservationId) {
      const row = db.prepare('SELECT startDate, endDate, checkInTime, checkOutTime, checkInDone, arrivalSasDoneAt FROM read_reservations WHERE id = ?').get(Number(reservationId));
      if (!row) return null;
      return {
        startDate: row.startDate, endDate: row.endDate, checkInTime: row.checkInTime, checkOutTime: row.checkOutTime, validated: Number(row.checkInDone || 0) === 1 || Boolean(row.arrivalSasDoneAt),
      };
    },

    /** The start a session had before the guest first moved it (its own start when never moved). */
    originalStart(reservationId, resourceId, date, currentStart) {
      const row = db.prepare('SELECT originalStart FROM guest_bath_shifts WHERE reservationId = ? AND resourceId = ? AND date = ? AND currentStart = ?')
        .get(Number(reservationId), Number(resourceId), date, currentStart);
      return row ? row.originalStart : currentStart;
    },

    /** Rule 3 — is a heating shift recorded on this session (its current start)? Free moves record nothing. */
    hasShift(reservationId, resourceId, date, currentStart) {
      return Boolean(db.prepare('SELECT 1 FROM guest_bath_shifts WHERE reservationId = ? AND resourceId = ? AND date = ? AND currentStart = ?')
        .get(Number(reservationId), Number(resourceId), date, currentStart));
    },

    /** The records whose session is no longer there (the staff moved or removed it) are dropped: another session placed at that hour is a free one. */
    pruneShifts(reservationId, resourceId, sessions) {
      const kept = new Set(sessions.map((s) => `${s.date}|${s.start}`));
      db.prepare('SELECT date, currentStart FROM guest_bath_shifts WHERE reservationId = ? AND resourceId = ?').all(Number(reservationId), Number(resourceId))
        .filter((row) => !kept.has(`${row.date}|${row.currentStart}`))
        .forEach((row) => this.forgetShift(reservationId, { resourceId, date: row.date, start: row.currentStart }));
    },

    forgetShift(reservationId, { resourceId, date, start }) {
      db.prepare('DELETE FROM guest_bath_shifts WHERE reservationId = ? AND resourceId = ? AND date = ? AND currentStart = ?')
        .run(Number(reservationId), Number(resourceId), date, start);
    },

    /** Rules 1-3 — what a written move leaves behind: a heating one its record, a free one none, on either side. */
    recordMove(reservationId, move) {
      if (move.heating) { this.recordShift(reservationId, { resourceId: move.resourceId, date: move.date, from: move.start, to: move.to }); return; }
      this.forgetShift(reservationId, { resourceId: move.resourceId, date: move.date, start: move.start });
      this.forgetShift(reservationId, { resourceId: move.resourceId, date: move.toDate || move.date, start: move.to });
    },

    recordShift(reservationId, { resourceId, date, from, to }) {
      const original = this.originalStart(reservationId, resourceId, date, from);
      db.prepare('DELETE FROM guest_bath_shifts WHERE reservationId = ? AND resourceId = ? AND date = ? AND originalStart = ?')
        .run(Number(reservationId), Number(resourceId), date, original);
      db.prepare('INSERT INTO guest_bath_shifts (reservationId, resourceId, date, originalStart, currentStart) VALUES (?, ?, ?, ?, ?)')
        .run(Number(reservationId), Number(resourceId), date, original, to);
    },
  };
}

module.exports = createArrivalTimesModel;
