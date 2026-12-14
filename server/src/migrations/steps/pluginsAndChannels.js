/**
 * The plugin tables, productisation, and the chore-free and guest-contact platform channels.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runPluginsAndChannels(db) {
  // ---------- PLUGINS — specs/plugins/plugins-phase-0-foundation.md §5 ----------
  {
    const { ensurePluginsTable, seedBuiltinPlugins, ensurePluginSettingsTable, ensureProvisioningTables, copyAppSettingsToPlugins, resyncAfterRollback } = require('../../plugins/hostSupport/pluginsSchema');
    ensurePluginsTable(db);
    ensurePluginSettingsTable(db);
    ensureProvisioningTables(db);
    if (process.env.SKIP_MIGRATIONS !== 'true') {
      seedBuiltinPlugins(db);
      // specs/plugins/plugins-phase-1-sdk.md §5 — the moved plugins read their settings from plugin_settings.
      copyAppSettingsToPlugins(db);
      resyncAfterRollback(db);
    }
  }

  // ---------- PRODUCTISATION — specs/plugins/plugins-phase-p-productisation.md §3.E ----------
  // After the plugins: the migration reads whether the SAS plugin is active. On an existing database it
  // writes, once, the wording the code held before phase P; a new database starts neutral.
  {
    const { applyProductisationSchema, runProductisationMigration } = require('../productisationMigration');
    applyProductisationSchema(db);
    if (process.env.SKIP_MIGRATIONS !== 'true') {
      const result = runProductisationMigration(db);
      if (result.action === 'migrated') {
        console.log(`[migration:productisation_v1] ${result.texts} text(s), ${result.mentions} mention(s), ${result.resources} resource sentence(s) kept`);
      }
    }
    // `direct` and every platform counted as a direct sale (rule 19).
    db.prepare("UPDATE platforms SET countsAsDirect = 1 WHERE name = 'direct'").run();
    require('../../domains/calendar/utils/platformNameFormat').refreshDirectChannels(db);
  }

  // ---------- CHORE-FREE CHANNELS — specs/platforms/airbnb-no-checkout-chores.md rule 8 ----------
  {
    const { applyChoreFreeChannelsSchema, runChoreFreeChannelsMigration } = require('../choreFreeChannelsMigration');
    applyChoreFreeChannelsSchema(db);
    if (process.env.SKIP_MIGRATIONS !== 'true') runChoreFreeChannelsMigration(db);
    require('../../domains/calendar/utils/platformNameFormat').refreshChoreFreeChannels(db);
  }

  // ---------- GUEST-CONTACT CHANNELS — specs/platforms/platform-settings-relay-and-review.md rules 1-6 ----------
  {
    const { applyPlatformGuestContactSchema, runPlatformGuestContactMigration } = require('../platformGuestContactMigration');
    applyPlatformGuestContactSchema(db);
    if (process.env.SKIP_MIGRATIONS !== 'true') runPlatformGuestContactMigration(db);
    require('../../domains/calendar/utils/platformNameFormat').refreshGuestContactChannels(db);
  }
}

module.exports = { run: runPluginsAndChannels };
