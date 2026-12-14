/**
 * The inert-support-account trigger, dropped and created again at every boot (specs/hosting/self-update-and-releases.md rule 39, reading
 * of 2026-11-11; specs/tech/architecture-boundaries.md rule 15): the support account is inert in the database itself, so a release that
 * predates it cannot reactivate it, give it a password or unflag it. Re-created each boot so a later change of its body takes effect.
 */
function recreateSupportAccountInertTrigger(db) {
  db.exec(`
    DROP TRIGGER IF EXISTS users_support_account_inert;
    CREATE TRIGGER users_support_account_inert
    BEFORE UPDATE ON users
    WHEN OLD.isSupportAccount = 1
      AND (NEW.isActive IS NOT OLD.isActive OR NEW.passwordHash IS NOT OLD.passwordHash
           OR NEW.isSupportAccount IS NOT 1)
    BEGIN
      SELECT RAISE(ABORT, 'SUPPORT_ACCOUNT_LOCKED');
    END
  `);
}

module.exports = { recreateSupportAccountInertTrigger };
