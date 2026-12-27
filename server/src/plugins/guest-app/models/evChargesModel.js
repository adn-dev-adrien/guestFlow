/**
 * The garage socket's charges and its plug-in session (specs/guest-app/guest-app-ev-charging.md §5). SQL only: the rules are `evCharging.js`'s.
 * One charge is open at a time (`endedAt IS NULL`, enforced by a partial unique index); the session is one row, `id = 1`.
 */

const parse = (row) => (row ? { ...row } : null);

function createEvChargesModel(db) {
  return {
    /** Runs `fn` as one unit: it nests as a savepoint inside the stay sale's own transaction, and a throw undoes both. */
    atomic(fn) {
      return db.transaction(fn)();
    },

    current() {
      return parse(db.prepare('SELECT * FROM guest_ev_charges WHERE endedAt IS NULL').get());
    },

    byId(id) {
      return parse(db.prepare('SELECT * FROM guest_ev_charges WHERE id = ?').get(Number(id)));
    },

    open({
      reservationId, chargerId, priceCentsPerKwh, startedAt, startIndex, indexUnit = null, startedBy = null,
    }) {
      const id = db.prepare(`
        INSERT INTO guest_ev_charges (reservationId, chargerId, priceCentsPerKwh, startedAt, startIndex, indexUnit, startedBy)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(Number(reservationId), chargerId, priceCentsPerKwh, startedAt, startIndex, indexUnit, startedBy == null ? null : String(startedBy)).lastInsertRowid;
      return this.byId(Number(id));
    },

    close(id, {
      endedAt, endIndex, endIndexReadAt, endedBy, energyDeciKwh, amountCents, flag = null,
    }) {
      db.prepare(`
        UPDATE guest_ev_charges SET endedAt = ?, endIndex = ?, endIndexReadAt = ?, endedBy = ?, energyDeciKwh = ?, amountCents = ?, flag = ?
        WHERE id = ? AND endedAt IS NULL
      `).run(endedAt, endIndex, endIndexReadAt, endedBy == null ? null : String(endedBy), energyDeciKwh, amountCents, flag, Number(id));
    },

    setLine(id, lineId, lineLabel) {
      db.prepare('UPDATE guest_ev_charges SET lineId = ?, lineLabel = ? WHERE id = ?').run(lineId, lineLabel, Number(id));
    },

    /** The stay's finished charges that billed something, newest first. */
    billedFor(reservationId) {
      return db.prepare(`
        SELECT * FROM guest_ev_charges WHERE reservationId = ? AND endedAt IS NOT NULL AND lineId IS NOT NULL ORDER BY endedAt DESC, id DESC
      `).all(Number(reservationId));
    },

    /** The stored custom line a charge was written as, found by the seller's key (`fulfilmentRef`). */
    lineOf(reservationId, chargeId) {
      return db.prepare('SELECT lineId, description FROM read_reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ? ORDER BY id DESC')
        .get(Number(reservationId), `ev-charge:${Number(chargeId)}`) || null;
    },

    session() {
      return parse(db.prepare('SELECT * FROM guest_ev_session WHERE id = 1').get());
    },

    startSession({ chargerId, startedAt, startIndex }) {
      db.prepare('INSERT OR REPLACE INTO guest_ev_session (id, chargerId, startedAt, startIndex, pushedAt) VALUES (1, ?, ?, ?, NULL)')
        .run(chargerId, startedAt, startIndex);
    },

    markPushed(at) {
      db.prepare('UPDATE guest_ev_session SET pushedAt = ? WHERE id = 1').run(at);
    },

    markIdle(at) {
      db.prepare('UPDATE guest_ev_session SET idleSince = ? WHERE id = 1').run(at);
    },

    endSession() {
      db.prepare('DELETE FROM guest_ev_session WHERE id = 1').run();
    },
  };
}

module.exports = createEvChargesModel;
