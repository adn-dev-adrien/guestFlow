/**
 * The active iCal sources the scheduled sync walks (specs/platforms/ical-import-hardening.md rule 4).
 */

function listActiveIcalSources(db) {
  return db.prepare(`
      SELECT * FROM ical_sources
      WHERE isActive = 1
      ORDER BY id
    `).all();
}

module.exports = { listActiveIcalSources };
