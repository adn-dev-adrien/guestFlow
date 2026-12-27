/**
 * Gate keys — guestFlow's storage for the Sowel connector (specs/guest-app/gate-access-sowel-connector.md §5).
 *
 * Two tables and nothing that decides about the gate:
 *   - `gate_key_results`: the LATEST outcome the house reported for each reservation (rules 9-12);
 *   - `gate_connector_state`: when the house last read the list, and whether the admins were already
 *     told it stopped (rules 17-18).
 *
 * A factory: the plugin builds it on `ctx.db`, tests on an in-memory database.
 */

const sdk = require('../sdk');

const { roles } = sdk;

const { ADMIN } = roles;

function createGateKeysModel(db) {
  // Rule 9 of the arrival hour — a composed stay opens its gate window at the event's earliest default check-in, not at its lead property's.
  const withEventClock = (row) => {
    if (!row || row.id == null) return row;
    const composed = sdk.coreModule('arrivalTimeChange').defaultCheckInOf(row.id, db);
    return composed ? { ...row, defaultCheckIn: composed } : row;
  };
  const clean = (value) => (value === undefined || value === null || value === '' ? null : String(value));
  const cleanId = (value) => {
    const id = Number(value);
    return value !== null && value !== '' && Number.isInteger(id) && id > 0 ? id : null;
  };

  function ensureStateRow() {
    db.prepare('INSERT OR IGNORE INTO gate_connector_state (id) VALUES (1)').run();
  }

  return {
    /** Runs `fn` in one database transaction: it commits whole, or rolls back whole on a throw. */
    transaction(fn) {
      return db.transaction(fn)();
    },

    get(reservationId) {
      return db.prepare('SELECT * FROM gate_key_results WHERE reservationId = ?').get(String(reservationId)) || null;
    },

    all() {
      return db.prepare('SELECT * FROM gate_key_results ORDER BY CAST(reservationId AS INTEGER), reservationId').all();
    },

    /** specs/guest-app/guest-app-bath-session-access.md rule 13 — the results filed for outside bath sessions (`session-<bookingId>`). */
    sessionResults() {
      return db.prepare("SELECT * FROM gate_key_results WHERE reservationId LIKE 'session-%' ORDER BY reservationId").all();
    },

    /**
     * Replaces the reservation's result with the one just received (rule 9). The listed window and
     * property are kept from the previous row when the new one carries none — that is what lets a
     * deleted reservation still be revoked (rule 6), with its stay (specs/guest-app/gate-access-sowel-connector.md rule 4b). `alertedError` is left to the caller: it is the alert
     * bookkeeping, not part of the outcome.
     */
    upsertResult(result) {
      db.prepare(`
        INSERT INTO gate_key_results
          (reservationId, action, ok, state, code, url, error, message, label, startsAt, endsAt, propertyId, receivedAt)
        VALUES
          (@reservationId, @action, @ok, @state, @code, @url, @error, @message, @label, @startsAt, @endsAt, @propertyId, @receivedAt)
        ON CONFLICT(reservationId) DO UPDATE SET
          action = excluded.action,
          ok = excluded.ok,
          state = excluded.state,
          code = excluded.code,
          url = excluded.url,
          error = excluded.error,
          message = excluded.message,
          label = COALESCE(excluded.label, gate_key_results.label),
          startsAt = COALESCE(excluded.startsAt, gate_key_results.startsAt),
          endsAt = COALESCE(excluded.endsAt, gate_key_results.endsAt),
          propertyId = COALESCE(excluded.propertyId, gate_key_results.propertyId),
          receivedAt = excluded.receivedAt
      `).run({
        reservationId: String(result.reservationId),
        action: String(result.action),
        ok: result.ok ? 1 : 0,
        state: clean(result.state),
        code: clean(result.code),
        url: clean(result.url),
        error: clean(result.error),
        message: clean(result.message),
        label: clean(result.label),
        startsAt: clean(result.startsAt),
        endsAt: clean(result.endsAt),
        propertyId: cleanId(result.propertyId),
        receivedAt: String(result.receivedAt),
      });
    },

    setAlertedError(reservationId, error) {
      db.prepare('UPDATE gate_key_results SET alertedError = ? WHERE reservationId = ?')
        .run(clean(error), String(reservationId));
    },

    /** Failures still worth an alert: the stay has not ended (rule 13). */
    failures(nowIso) {
      return db.prepare(`
        SELECT * FROM gate_key_results
        WHERE ok = 0 AND (endsAt IS NULL OR endsAt > ?)
        ORDER BY startsAt, reservationId
      `).all(String(nowIso));
    },

    /** Keys the house reports as created and not revoked since (the settings card). */
    countCreated() {
      return Number(db.prepare(
        "SELECT COUNT(*) AS n FROM gate_key_results WHERE action = 'create' AND ok = 1",
      ).get().n || 0);
    },

    readState() {
      const row = db.prepare('SELECT lastReadAt, staleAlertedAt FROM gate_connector_state WHERE id = 1').get();
      return { lastReadAt: row ? row.lastReadAt || null : null, staleAlertedAt: row ? row.staleAlertedAt || null : null };
    },

    /** A read of the list: stamps it, and clears the « not read » alert (rule 18). */
    recordRead(nowIso) {
      ensureStateRow();
      db.prepare('UPDATE gate_connector_state SET lastReadAt = ?, staleAlertedAt = NULL WHERE id = 1').run(String(nowIso));
    },

    markStaleAlerted(nowIso) {
      ensureStateRow();
      db.prepare('UPDATE gate_connector_state SET staleAlertedAt = ? WHERE id = 1').run(String(nowIso));
    },

    /** Every active admin — the recipients of the connector's pushes (rule 14). */
    adminUserIds() {
      return db.prepare(`
        SELECT DISTINCT u.id FROM read_users u
        JOIN read_user_roles r ON r.userId = u.id
        WHERE u.isActive = 1 AND r.role = ?
        ORDER BY u.id
      `).all(ADMIN).map((row) => Number(row.id));
    },

    /**
     * The stays that may need a key: live reservations around now, and every cancelled or deleted one
     * guestFlow holds a result for. The date filter is a coarse pre-selection on calendar days; the
     * exact instants are decided by `utils/gateKeys.js`.
     */
    activeStaysAround(fromYmd, toYmd) {
      return db.prepare(`
        SELECT r.id, r.reservationNumber, r.startDate, r.endDate, r.checkInTime, r.checkOutTime,
               r.propertyId, p.defaultCheckIn, p.name AS propertyName, c.firstName AS clientFirstName,
               g.action AS resultAction, g.ok AS resultOk
        FROM read_reservations r
        LEFT JOIN read_properties p ON p.id = r.propertyId
        LEFT JOIN read_clients c ON c.id = r.clientId
        LEFT JOIN gate_key_results g ON g.reservationId = r.id
        WHERE r.kind = 'reservation'
          AND r.endDate >= ?
          AND (r.startDate <= ? OR g.reservationId IS NOT NULL)
        ORDER BY r.startDate, r.id
      `).all(String(fromYmd), String(toYmd)).map(withEventClock);
    },

    /**
     * Results whose reservation is no longer a live one: cancelled, deleted (or anything else).
     * `livePropertyId` is the reservation's when it still exists; `propertyId` is the stored one, the
     * only one left for a deleted reservation. The property name follows whichever is known.
     */
    resultsWithoutLiveStay() {
      return db.prepare(`
        SELECT g.*, r.id AS rowId, r.reservationNumber, r.startDate, r.endDate, r.checkInTime, r.checkOutTime,
               r.propertyId AS livePropertyId, p.defaultCheckIn, p.name AS propertyName, c.firstName AS clientFirstName
        FROM gate_key_results g
        LEFT JOIN read_reservations r ON r.id = g.reservationId
        LEFT JOIN read_properties p ON p.id = COALESCE(r.propertyId, g.propertyId)
        LEFT JOIN read_clients c ON c.id = r.clientId
        WHERE (r.id IS NULL OR r.kind <> 'reservation') AND g.reservationId NOT LIKE 'session-%'
        ORDER BY CAST(g.reservationId AS INTEGER), g.reservationId
      `).all();
    },

    /** Every property of the catalogue, with or without a stay in sight (rule 4c, contract v4). */
    properties() {
      return db.prepare('SELECT id AS propertyId, name AS propertyName FROM read_properties ORDER BY id').all();
    },

    /** What the label of a reservation is built from, when it still exists. */
    stayFor(reservationId) {
      if (!/^\d+$/.test(String(reservationId))) return null;
      const row = db.prepare(`
        SELECT r.id, r.kind, r.reservationNumber, r.startDate, r.endDate, r.checkInTime, r.checkOutTime,
               r.propertyId, p.defaultCheckIn, p.name AS propertyName, c.firstName AS clientFirstName
        FROM read_reservations r
        LEFT JOIN read_properties p ON p.id = r.propertyId
        LEFT JOIN read_clients c ON c.id = r.clientId
        WHERE r.id = ?
      `).get(Number(reservationId));
      return withEventClock(row) || null;
    },
  };
}

/**
 * `gate_key_results.propertyId` (specs/guest-app/gate-access-sowel-connector.md rule 4b): added to databases that predate it,
 * then filled from the reservation for every row whose reservation still exists. A row whose
 * reservation was deleted before this column existed stays NULL — its revoke goes out without a
 * `stay` block. Idempotent; the plugin's `stay_property_v1` migration runs it.
 */
function migratePropertyId(db) {
  const columns = db.prepare('PRAGMA table_info(gate_key_results)').all().map((c) => c.name);
  if (!columns.includes('propertyId')) db.exec('ALTER TABLE gate_key_results ADD COLUMN propertyId INTEGER');
  return db.prepare(`
    UPDATE gate_key_results
    SET propertyId = (SELECT r.propertyId FROM read_reservations r WHERE r.id = gate_key_results.reservationId)
    WHERE propertyId IS NULL
      AND EXISTS (SELECT 1 FROM read_reservations r WHERE r.id = gate_key_results.reservationId)
  `).run().changes;
}

/**
 * specs/guest-app/guest-app-bath-session-access.md rule 13 — `gate_key_results.reservationId` held an INTEGER PRIMARY KEY (a rowid), which refuses `session-<bookingId>`: the table is rebuilt with a TEXT
 * key in the migration's transaction, every row copied (`12` becomes `'12'`, and every comparison with a reservation's id still holds), the row count checked. A table already TEXT is left alone.
 */
function migrateTextId(db) {
  const stored = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'gate_key_results'").get();
  if (!stored || /reservationId\s+TEXT/i.test(stored.sql)) return;
  const before = db.prepare('SELECT COUNT(*) AS n FROM gate_key_results').get().n;
  const columns = db.prepare('PRAGMA table_info(gate_key_results)').all().map((c) => c.name);
  db.exec(`
    CREATE TABLE gate_key_results_v2 (
      reservationId TEXT PRIMARY KEY,
      action        TEXT NOT NULL,
      ok            INTEGER NOT NULL,
      state         TEXT,
      code          TEXT,
      url           TEXT,
      error         TEXT,
      message       TEXT,
      label         TEXT,
      startsAt      TEXT,
      endsAt        TEXT,
      receivedAt    TEXT NOT NULL,
      alertedError  TEXT,
      propertyId    INTEGER
    );
  `);
  const copied = columns.join(', ');
  db.exec(`INSERT INTO gate_key_results_v2 (${copied}) SELECT ${copied} FROM gate_key_results`);
  if (db.prepare('SELECT COUNT(*) AS n FROM gate_key_results_v2').get().n !== before) throw new Error('gate_key_results rebuild lost rows');
  db.exec('DROP TABLE gate_key_results; ALTER TABLE gate_key_results_v2 RENAME TO gate_key_results;');
}

module.exports = createGateKeysModel;
module.exports.createGateKeysModel = createGateKeysModel;
module.exports.migratePropertyId = migratePropertyId;
module.exports.migrateTextId = migrateTextId;
