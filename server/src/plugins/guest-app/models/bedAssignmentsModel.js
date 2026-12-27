/**
 * `guest_bed_assignments` (specs/guest-app/guest-app-party-and-beds.md §5): the beds and cots a guest placed on the plan of the lodging, one row per stay.
 * `planHash` is the structure of the plan the assignment was made on (rule 29).
 */

const parse = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};

function createBedAssignmentsModel(db) {
  return {
    /** → `{ beds, cots, message, planHash, validatedAt }` or null. */
    get(reservationId) {
      const row = db.prepare('SELECT * FROM guest_bed_assignments WHERE reservationId = ?').get(Number(reservationId));
      return row ? {
        beds: parse(row.bedsJson), cots: parse(row.cotsJson), message: row.message, planHash: row.planHash, validatedAt: row.validatedAt,
      } : null;
    },

    /** Replaces the stay's assignment (last write wins). */
    save(reservationId, {
      beds, cots, message, planHash, now,
    }) {
      const at = now.toISOString();
      db.prepare(`INSERT INTO guest_bed_assignments (reservationId, bedsJson, cotsJson, message, planHash, validatedAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(reservationId) DO UPDATE SET bedsJson = excluded.bedsJson, cotsJson = excluded.cotsJson, message = excluded.message, planHash = excluded.planHash,
          validatedAt = excluded.validatedAt, updatedAt = excluded.updatedAt`)
        .run(Number(reservationId), JSON.stringify(beds), JSON.stringify(cots), String(message || ''), planHash, at, at);
    },
  };
}

module.exports = createBedAssignmentsModel;
