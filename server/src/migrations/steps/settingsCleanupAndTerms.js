/**
 * Settings rationalization, the removed lost-items feature and the CGV acceptance columns and links.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */
const { appSettingsColumnAdder } = require('./appSettingsColumns');

function runSettingsCleanupAndTerms(db) {
  const tryAddAppSettingsCol = appSettingsColumnAdder(db);

  // ---------- SETTINGS RATIONALIZATION ----------
  // Derived email identity, per-template automatic sending, dropped settings
  // (specs/settings/settings-rationalization.md §5). Idempotent.
  {
    const { runSettingsRationalizationMigration } = require('../settingsRationalizationMigration');
    const { identityNormalised, templatesSetToManual, dropped } = runSettingsRationalizationMigration(db);
    if (identityNormalised) console.log('[migration:settings-rationalization] email identity now derived from Établissement');
    if (templatesSetToManual) console.log(`[migration:settings-rationalization] ${templatesSetToManual} email template(s) set back to « manual »`);
    if (dropped.length) console.log(`[migration:settings-rationalization] dropped ${dropped.join(', ')}`);
  }

  // ---------- « OBJETS OUBLIÉS » REMOVED (specs/emails/guest-email-sequence.md rule 33, 2026-09-28) ----------
  // One-shot: the stored templates lose their `{{lostItemsParagraph}}` line (operator edits kept).
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'remove_lost_items_token_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runStripLostItemsTokenMigration } = require('../removeLostItemsMigration');
      const updated = db.transaction(() => {
        const count = runStripLostItemsTokenMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return count;
      })();
      console.log(`[migration:remove-lost-items] ${updated} template field(s) no longer quote the lost items`);
    }
  }
  // Idempotent: `reservations.lostItems` was empty on every production row when it was dropped.
  try {
    if (require('../removeLostItemsMigration').dropLostItemsColumn(db)) {
      console.log('[migration:remove-lost-items] dropped reservations.lostItems');
    }
  } catch (err) {
    // A column left behind is inert (nothing reads it any more): never block the boot on it.
    console.warn('[migration:remove-lost-items] reservations.lostItems not dropped:', err.message);
  }

  // ---------- CGV (specs/reservations/terms-acceptance-record.md §5) ----------
  // The draft the operator edits, the published versions (insert-only: a version is never edited nor
  // deleted — it is what a guest accepted), and the acceptances recorded on public booking requests.
  // specs/gift-vouchers/gift-voucher-campaigns.md rule 37 — one document per activity: a database from before it holds the
  // single-document tables, rebuilt here with every row kept as the `lodging` activity.
  {
    const termsPerActivity = require('../termsPerActivityMigration');
    if (termsPerActivity.migrateTermsPerActivity(db)) console.log('[migration:terms-per-activity] CGV tables rebuilt, existing rows kept as the lodging activity');
    // Not in schema.sql: on an older database the baseline runs before the rebuild adds these columns.
    db.exec('CREATE INDEX IF NOT EXISTS idx_terms_acceptances_subject ON terms_acceptances (activity, subjectType, subjectRef)');
  }
  tryAddAppSettingsCol('requireTermsAcceptance', 'ALTER TABLE app_settings ADD COLUMN requireTermsAcceptance INTEGER NOT NULL DEFAULT 1');
  tryAddAppSettingsCol('lastSeenPluginVersion', "ALTER TABLE app_settings ADD COLUMN lastSeenPluginVersion TEXT DEFAULT ''");
  // One-shot: the confirmation email links to the CGV the guest accepted (rules 26-27).
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'terms_cgv_url_confirmation_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runConfirmationCgvLinkMigration } = require('../migrateConfirmationCgvLink');
      const tx = db.transaction(() => {
        const updated = runConfirmationCgvLinkMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return updated;
      });
      const updated = tx();
      console.log(`[migration:terms-cgv-url] ${updated} confirmation template field(s) now link to the accepted CGV`);
    }
  }

  // ---------- CGV LINK UNDER ITS CONDITION — specs/emails/guest-email-texts-made-simple.md rule 36 ----------
  {
    const migrationName = 'cgv_link_condition_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { runCgvLinkConditionMigration } = require('../migrateCgvLinkCondition');
      const updated = db.transaction(() => {
        const n = runCgvLinkConditionMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return n;
      })();
      console.log(`[migration:cgv-link-condition] ${updated} template field(s) leave the CGV sentence out while there is no link`);
    }
  }
}

module.exports = { run: runSettingsCleanupAndTerms };
