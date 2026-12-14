/**
 * SQL moved out of server/scripts/seed-e2e.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function updateUsersPasswordHash(db, hashPassword, id) {
  return db.prepare("UPDATE users SET passwordHash = ?, mustChangePassword = 0, updatedAt = datetime('now') WHERE id = ?").run(hashPassword, id);
}

function updateAppSettingsOnboardingCompletedAt(db) {
  return db.prepare("UPDATE app_settings SET onboardingCompletedAt = datetime('now') WHERE onboardingCompletedAt IS NULL").run();
}

module.exports = {
  updateUsersPasswordHash,
  updateAppSettingsOnboardingCompletedAt,
};
