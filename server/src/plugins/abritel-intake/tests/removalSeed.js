// specs/plugins/plugin-removal-resilience.md rule 11 — an Abritel mail intake applied to the platform stay.
module.exports = {
  seed(db, { stays }) {
    db.prepare(`INSERT INTO abritel_intakes (messageId, receivedAt, bookingNumber, parsed, status, reservationId, appliedAt)
      VALUES ('removal-seed-abritel', datetime('now'), 'HA-SEED01', '{}', 'applied', ?, datetime('now'))`).run(stays.platform.id);
  },
};
