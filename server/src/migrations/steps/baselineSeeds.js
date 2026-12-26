/**
 * What a database needs in its rows rather than in its schema, ensured on every boot and idempotent: the default admin and the
 * support account, the default resource, the « direct » channel, the seeded catalogue options, the default e-mail templates,
 * the neutral e-mail mention, the translation catalogue, and the handle helpers other modules call (`db.generateDevisNumber`,
 * `db.ensureDefault*`). `schema.sql` is the whole schema (specs/tech/migrations-baseline.md); this file holds no
 * migration of an older database. The order is the order the rows were seeded in, which fixes their ids.
 * Replayed by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8).
 */
const crypto = require('crypto');
const { hashPassword } = require('../../domains/settings/utils/passwordHash');
const { SUPPORT_USER_EMAIL } = require('../../domains/settings/utils/supportAccess');

const NEUTRAL_BREAKFAST = {
  section: 'extras',
  offerFr: 'le petit-déjeuner{{#if hasPrice}} ({{price}} par personne et par jour){{/if}}',
  offerEn: 'breakfast{{#if hasPrice}} ({{price}} per person per day){{/if}}',
  bookedFr: 'Le petit-déjeuner est réservé pour chaque matin du séjour.',
  bookedEn: 'Breakfast is booked for every morning of your stay.',
};

function ensureDefaultAdmin(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n !== 0) return;
  const { DEFAULT_ADMIN_EMAIL, DEFAULT_ADMIN_PASSWORD } = require('../../domains/settings/constants/authDefaults');
  db.prepare('INSERT INTO users (email, passwordHash, mustChangePassword) VALUES (?, ?, 1)')
    .run(DEFAULT_ADMIN_EMAIL, hashPassword(DEFAULT_ADMIN_PASSWORD));
  const adminId = db.prepare('SELECT id FROM users WHERE email = ?').get(DEFAULT_ADMIN_EMAIL).id;
  db.prepare('INSERT OR IGNORE INTO user_roles (userId, role) VALUES (?, ?)').run(adminId, 'admin');
  console.log('[seed:admin] default admin created — change the password on first login');
}

// The « Support GuestFlow » user (specs/hosting/hosting-h2-account-security.md rule 14): an admin account that is never active and
// holds a password nobody knows; told by `users.isSupportAccount`, never by its email (rule 21).
function ensureSupportAccount(db) {
  if (db.prepare('SELECT id FROM users WHERE isSupportAccount = 1').get()) return;
  const id = Number(db.prepare(`
    INSERT INTO users (email, passwordHash, firstName, lastName, mustChangePassword, isActive, isSupportAccount)
    VALUES (?, ?, 'Support', 'GuestFlow', 0, 0, 1)
  `).run(SUPPORT_USER_EMAIL, hashPassword(crypto.randomBytes(32).toString('base64'))).lastInsertRowid);
  db.prepare("INSERT OR IGNORE INTO user_roles (userId, role) VALUES (?, 'admin')").run(id);
}

function seedNeutralMentions(db) {
  if (db.prepare('SELECT 1 FROM email_mentions LIMIT 1').get()) return;
  const breakfast = db.prepare("SELECT id FROM options WHERE autoOptionType = 'breakfast' ORDER BY id").all();
  if (!breakfast.length) return;
  const id = Number(db.prepare(`
    INSERT INTO email_mentions (section, offerFr, offerEn, bookedFr, bookedEn, priceSource, sortOrder)
    VALUES (@section, @offerFr, @offerEn, @bookedFr, @bookedEn, 'min', 1)
  `).run(NEUTRAL_BREAKFAST).lastInsertRowid);
  for (const o of breakfast) db.prepare('INSERT INTO email_mention_options (mentionId, optionId) VALUES (?, ?)').run(id, o.id);
}

// The rows the schema itself reads: the settings row, the sequences of the line numbers, the initial VAT period (the rate of the settings).
function ensureSchemaRows(db) {
  db.prepare('INSERT OR IGNORE INTO app_settings (id) VALUES (1)').run();
}

// The option and resource texts the boot translation collection reads: the tables, the read views being created after the boot steps.
const TABLE_LOOKUPS = {
  optionTexts: (db) => db.prepare('SELECT id, title, description, category FROM options').all(),
  resourceNames: (db) => db.prepare('SELECT id, name FROM resources').all(),
};

function ensureLineSequencesAndVatPeriod(db) {
  const sequence = db.prepare('INSERT OR IGNORE INTO line_id_sequence (tbl, last) VALUES (?, 0)');
  for (const table of ['reservation_options', 'reservation_resources', 'reservation_custom_options']) sequence.run(table);
  db.prepare(`INSERT INTO vat_periods (regime, rate, basis, note)
    SELECT 'subject', COALESCE((SELECT vatRate FROM app_settings WHERE id = 1), 10), 'all', 'initial'
    WHERE NOT EXISTS (SELECT 1 FROM vat_periods)`).run();
}

function run(db, { fresh = false } = {}) {
  // The plugin host's own tables (`plugins`, `plugin_settings`, the provisioning pair) belong to the host, not to schema.sql.
  const hostSchema = require('../../plugins/hostSupport/pluginsSchema');
  hostSchema.ensurePluginsTable(db);
  hostSchema.ensurePluginSettingsTable(db);
  hostSchema.ensureProvisioningTables(db);
  require('../../domains/payments/models/standaloneSalesSchema').ensureStandaloneSalesSchema(db);
  ensureSchemaRows(db);
  ensureDefaultAdmin(db);

  // Seed default resource: baby bed (global = no resource_properties rows).
  const babyBed = db.prepare(`
  SELECT r.id FROM resources r
  WHERE lower(r.name) = lower('Lit bébé')
    AND NOT EXISTS (SELECT 1 FROM resource_properties rp WHERE rp.resourceId = r.id)
`).get();
  if (!babyBed) {
    db.prepare('INSERT INTO resources (name, quantity, price, note) VALUES (?, ?, ?, ?)')
      .run('Lit bébé', 1, 0, 'Ressource par défaut');
  }

  function ensureDefaultTimedOptionsForProperty(propertyId) {
    const pid = Number(propertyId);
    if (!Number.isFinite(pid) || pid <= 0) return;

    // Their English names live in the translation catalogue (specs/site/translation-catalogue.md §5 —
    // `defaultTranslations.js`), filled in on the boot that follows this seed.
    const defaults = [
      {
        autoOptionType: 'early_check_in',
        title: 'Arrivée anticipée',
        description: "Option automatique si arrivée avant l'heure par défaut",
        autoEnabled: 1,
        autoPricingMode: 'proportional',
        autoFullNightThreshold: '10:00',
      },
      {
        autoOptionType: 'late_check_out',
        title: 'Départ tardif',
        description: "Option automatique si départ après l'heure par défaut",
        autoEnabled: 1,
        autoPricingMode: 'proportional',
        autoFullNightThreshold: '17:00',
      },
    ];

    const findScopedByType = db.prepare(`
    SELECT o.id, o.price, o.autoEnabled, o.autoPricingMode, o.autoFullNightThreshold
    FROM options o
    INNER JOIN property_options po ON po.optionId = o.id
    WHERE po.propertyId = ? AND o.autoOptionType = ?
    LIMIT 1
  `);
    const findGlobalByType = db.prepare(`
    SELECT o.id, o.price, o.autoEnabled, o.autoPricingMode, o.autoFullNightThreshold
    FROM options o
    WHERE o.autoOptionType = ?
      AND NOT EXISTS (SELECT 1 FROM property_options po WHERE po.optionId = o.id)
    LIMIT 1
  `);
    const insertOption = db.prepare(
      // composed-stay-shared-options rule 2 — the arrival and departure articles of a property created after the seed are stay-wide from birth.
      `INSERT INTO options (title, description, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold, stayWide)
     VALUES (?, ?, 'per_stay', 0, ?, ?, ?, ?, 1)`);
    const insertLink = db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)');
    const upgradeLegacyTimedOption = db.prepare(`
    UPDATE options
    SET
      autoEnabled = 1,
      autoPricingMode = 'proportional',
      autoFullNightThreshold = COALESCE(NULLIF(autoFullNightThreshold, ''), ?)
    WHERE id = ?
  `);
    const tx = db.transaction(() => {
      for (const def of defaults) {
        const existing = findScopedByType.get(pid, def.autoOptionType);
        const globalExisting = existing ? null : findGlobalByType.get(def.autoOptionType);
        const candidate = existing || globalExisting;

        if (candidate) {
          const isLegacyDisabledFixedZero = Number(candidate.autoEnabled || 0) !== 1
            && String(candidate.autoPricingMode || 'fixed') === 'fixed'
            && Number(candidate.price || 0) === 0;
          if (isLegacyDisabledFixedZero) {
            upgradeLegacyTimedOption.run(def.autoFullNightThreshold, Number(candidate.id));
          }
          continue;
        }

        const created = insertOption.run(
          def.title,
          def.description,
          def.autoOptionType,
          Number(def.autoEnabled || 0),
          def.autoPricingMode || 'fixed',
          def.autoFullNightThreshold,
        );
        insertLink.run(pid, Number(created.lastInsertRowid));
      }
    });

    tx();
  }

  function generateDevisNumber() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const prefix = `${year}-${month}-`;
    const existing = db.prepare(
      "SELECT devisNumber FROM reservations WHERE kind = 'devis' AND devisNumber LIKE ? ORDER BY devisNumber DESC LIMIT 1"
    ).get(`${prefix}%`);
    let increment = 1;
    if (existing) {
      const parts = existing.devisNumber.split('-');
      increment = parseInt(parts[2] || '0', 10) + 1;
    }
    // A number retired by a deleted devis is never handed out again (specs/site/public-request-abuse-and-grouping.md
    // rules 10 and 35): a quote number may have gaps, not repeats.
    const retired = db.prepare('SELECT lastIncrement FROM devis_number_retired WHERE prefix = ?').get(prefix);
    if (retired && Number(retired.lastIncrement) >= increment) increment = Number(retired.lastIncrement) + 1;
    return `${prefix}${String(increment).padStart(3, '0')}`;
  }
  db.generateDevisNumber = generateDevisNumber;

  // Initialize default timed options for existing properties when schema supports it.
  // Silent when the schema isn't ready or the property table is empty; surfaces a count line
  // only on boots that actually initialised. Real errors bubble up via console.error.
  try {
    const optionColumns = db.prepare('PRAGMA table_info(options)').all().map((col) => col.name);
    const requiredTimedColumns = ['autoOptionType', 'autoEnabled', 'autoPricingMode', 'autoFullNightThreshold'];
    const hasTimedColumns = requiredTimedColumns.every((name) => optionColumns.includes(name));
    if (hasTimedColumns) {
      const propertyIds = db.prepare('SELECT id FROM properties').all().map((row) => Number(row.id));
      propertyIds.forEach((propertyId) => ensureDefaultTimedOptionsForProperty(propertyId));
      if (propertyIds.length > 0) {
        console.log(`[seed:timed-options] checked ${propertyIds.length} property(ies)`);
      }
    }
  } catch (error) {
    console.error(`[seed:timed-options] failed: ${error.message}`);
  }

  db.ensureDefaultTimedOptionsForProperty = ensureDefaultTimedOptionsForProperty;
  db.ensureDefaultTimedOptionsForProperty = ensureDefaultTimedOptionsForProperty;

  // Every default channel counts as direct from the start; the `platforms` row of « direct » is the one the stays read.
  db.prepare("INSERT OR IGNORE INTO platforms (name) VALUES ('direct')").run();

  const { ensureDefaultBedLinenOption } = require('../../domains/catalogue/models/bedLinenSeed');
  ensureDefaultBedLinenOption(db);
  db.ensureDefaultBedLinenOption = ensureDefaultBedLinenOption;
  const { ensureDefaultBathroomLinenOption } = require('../../domains/catalogue/models/bathroomLinenSeed');
  ensureDefaultBathroomLinenOption(db);
  db.ensureDefaultBathroomLinenOption = ensureDefaultBathroomLinenOption;
  const { ensureDefaultBathMatOption } = require('../../domains/catalogue/models/bathMatSeed');
  ensureDefaultBathMatOption(db);
  db.ensureDefaultBathMatOption = ensureDefaultBathMatOption;
  const { ensureDefaultBreakfastOption } = require('../../domains/catalogue/models/breakfastSeed');
  ensureDefaultBreakfastOption(db);
  db.ensureDefaultBreakfastOption = ensureDefaultBreakfastOption;
  const { ensureCleaningOptionTagged } = require('../../domains/catalogue/models/cleaningOptionSeed');
  ensureCleaningOptionTagged(db);
  db.ensureCleaningOptionTagged = ensureCleaningOptionTagged;
  const { ensureCancellationInsuranceOption } = require('../../domains/catalogue/models/cancellationInsuranceSeed');
  ensureCancellationInsuranceOption(db);
  db.ensureCancellationInsuranceOption = ensureCancellationInsuranceOption;
  const { ensureBabyBedSupplementOption } = require('../../domains/catalogue/models/babyBedSupplementSeed');
  ensureBabyBedSupplementOption(db);
  db.ensureBabyBedSupplementOption = ensureBabyBedSupplementOption;
  if (fresh) {
    // A new catalogue puts breakfast in « Restauration » and ticks the articles that are one line for the whole stay.
    require('../../domains/catalogue/models/optionCategoriesMigration').runBreakfastCategoryMigration(db);
    require('../../domains/catalogue/utils/stayWideOptions').seedStayWideOptions(db);
  }

  const { ensureDefaultEmailTemplates } = require('../../domains/emails/models/defaultEmailTemplatesSeed');
  ensureDefaultEmailTemplates(db);
  db.ensureDefaultEmailTemplates = ensureDefaultEmailTemplates;
  // No template of a new installation sends by itself until the operator asks for it (the safe default is « ask me »).
  if (fresh) db.prepare("UPDATE email_templates SET sendMode = 'manual' WHERE sendMode = 'auto'").run();

  const orphans = countOrphanPaidLinks(db);
  if (orphans > 0) console.warn(`[integrity] ${orphans} lien(s) de paiement payé(s) sans séjour (supprimé avant le garde-fou) : conservés tels quels`);

  const { seedBuiltinPlugins } = require('./builtinPluginsSeed');
  seedBuiltinPlugins(db);

  seedNeutralMentions(db);
  db.prepare("UPDATE platforms SET countsAsDirect = 1 WHERE name = 'direct'").run();
  const platformNameFormat = require('../../domains/catalogue/utils/platformNameFormat');
  platformNameFormat.refreshDirectChannels(db);
  platformNameFormat.refreshChoreFreeChannels(db);
  platformNameFormat.refreshBabyBedFreeChannels(db);
  platformNameFormat.refreshGuestContactChannels(db);

  try {
    const { collectSources, isCoreKey } = require('../../domains/emails/utils/translationCollector');
    const { applyDefaultTranslations } = require('../../domains/emails/models/translationCatalogueMigration');
    const catalogue = require('../../domains/emails/models/translationsModel').create(db);
    catalogue.collect(collectSources(db, TABLE_LOOKUPS), { keep: (entryKey) => !isCoreKey(entryKey) });
    applyDefaultTranslations(catalogue);
  } catch (err) {
    console.warn('[translations] collecte au démarrage impossible :', err.message);
  }

  ensureSupportAccount(db);
  pruneIneligiblePushSubscriptions(db);
  ensureLineSequencesAndVatPeriod(db);
  require('../../domains/finance/models/vatRegimeModel').syncMirror(db);
}

/**
 * Boot cleanup of push subscriptions (specs/guest-app/pwa-push-notifications.md rule 13), reading the tables: the read
 * views are created after the boot steps. Deletes the devices of an owner who is not an active, non-support
 * administrator, so a row left by an older version cannot come back to life when the account is reactivated.
 * Idempotent. Returns the number of rows deleted.
 */
/**
 * Paid online payments left without a stay: `payment_links` carries no foreign key, so a stay deleted before the delete guard
 * (specs/plugins/plugins-phase-3a-online-payment.md rule 27) left its money record behind. A link retired after the guest paid it keeps
 * its `paidAt` (rule 8), so it counts too. A boot step: it reads the tables, the views not existing yet (specs/tech/owner-read-views.md, rule 7).
 */
function countOrphanPaidLinks(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get()) return 0;
  return db.prepare(`
    SELECT COUNT(*) AS n FROM payment_links l
     WHERE (l.status = 'paid' OR l.paidAt IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = l.reservationId)
  `).get().n;
}

function pruneIneligiblePushSubscriptions(db) {
  const has = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  if (!has('push_subscriptions') || !has('users') || !has('user_roles')) return 0;
  return db.prepare(`
    DELETE FROM push_subscriptions
    WHERE userId NOT IN (
      SELECT u.id FROM users u
      JOIN user_roles r ON r.userId = u.id AND r.role = 'admin'
      WHERE u.isActive = 1 AND u.isSupportAccount = 0
    )
  `).run().changes;
}

module.exports = { countOrphanPaidLinks, pruneIneligiblePushSubscriptions, run, ensureSchemaRows, ensureLineSequencesAndVatPeriod, ensureSupportAccount, seedNeutralMentions };
