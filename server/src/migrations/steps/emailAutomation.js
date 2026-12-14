/**
 * Payment-link and installment schemas, default e-mail templates and the one-shot rewrites of their anchors (specs/emails/email-automation.md).
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runEmailAutomation(db) {
  // ---------- EMAIL AUTOMATION — specs/emails/email-automation.md ----------
  // Two tables: `email_templates` (CRUD-able library) + `email_log` (every send attempt,
  // regardless of mode). Both idempotent at boot. The `stableKey` column on templates is
  // what `defaultEmailTemplatesSeed` uses to detect "already inserted this registry entry"
  // — null for operator-created rows, unique-non-null for registry-seeded ones.
  db.exec(`
  CREATE TABLE IF NOT EXISTS email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stableKey TEXT UNIQUE,
    name TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    dayOffset INTEGER NOT NULL,
    sendMode TEXT NOT NULL DEFAULT 'manual',
    enabled INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    CHECK (sendMode IN ('auto', 'manual'))
  );
  CREATE INDEX IF NOT EXISTS idx_email_templates_enabled_offset
    ON email_templates(enabled, dayOffset);

  CREATE TABLE IF NOT EXISTS email_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    templateId INTEGER,
    reservationId INTEGER NOT NULL,
    sentAt TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL,
    errorMessage TEXT DEFAULT '',
    renderedSubject TEXT NOT NULL,
    renderedBody TEXT NOT NULL,
    recipientEmail TEXT NOT NULL DEFAULT '',
    CHECK (status IN ('sent', 'failed', 'acknowledged-skip'))
  );
  CREATE INDEX IF NOT EXISTS idx_email_log_reservation ON email_log(reservationId);
  CREATE INDEX IF NOT EXISTS idx_email_log_status_sent ON email_log(status, sentAt DESC);
  CREATE INDEX IF NOT EXISTS idx_email_log_template_res ON email_log(templateId, reservationId);

  -- Manually-queued emails (specs/emails/manual-email-from-template.md §5). One row per (template,
  -- reservation) pair the operator explicitly asked to send. Merged into the derived pending
  -- list; removed on send / acknowledge. FK cascade cleans up when a template or reservation
  -- is deleted.
  CREATE TABLE IF NOT EXISTS email_manual_queue (
    templateId    INTEGER NOT NULL,
    reservationId INTEGER NOT NULL,
    createdAt     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (templateId, reservationId),
    FOREIGN KEY (templateId)    REFERENCES email_templates(id) ON DELETE CASCADE,
    FOREIGN KEY (reservationId) REFERENCES reservations(id)    ON DELETE CASCADE
  );
`);

  // specs/emails/mark-email-sent-manually.md §5 — `channel` records HOW a logged email left: 'smtp'
  // (sent by GuestFlow) or 'manual' (operator marked it sent from the platform's messaging).
  // Additive, idempotent; historical rows default to 'smtp' (they were SMTP sends).
  {
    const emailLogCols = db.prepare('PRAGMA table_info(email_log)').all().map((c) => c.name);
    if (!emailLogCols.includes('channel')) {
      db.exec("ALTER TABLE email_log ADD COLUMN channel TEXT NOT NULL DEFAULT 'smtp'");
    }
  }

  // Online payment links (specs/payments/online-payments-qonto.md §5). One row per Qonto payment link issued
  // for a reservation/devis. `reference` reconciliation is by reservationId; the polling pass reads
  // `status='open'` rows and flips them to 'paid'. Amounts are stored in cents (integer, exact).
  db.exec(`
  CREATE TABLE IF NOT EXISTS payment_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    type TEXT NOT NULL,
    providerLinkId TEXT,
    url TEXT NOT NULL DEFAULT '',
    amountCents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'EUR',
    status TEXT NOT NULL DEFAULT 'open',
    providerPaymentId TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    paidAt TEXT,
    expiresAt TEXT,
    CHECK (type IN ('deposit', 'balance', 'full', 'complement')),
    CHECK (status IN ('open', 'paid', 'expired', 'cancelled'))
  );
  CREATE INDEX IF NOT EXISTS idx_payment_links_reservation ON payment_links(reservationId);
  CREATE INDEX IF NOT EXISTS idx_payment_links_status ON payment_links(status);
`);

  // Poll cadence stamp (specs/payments/payment-polling-fair-use.md §5). NULL = never polled under the decaying
  // cadence, so every existing open link is due once on the first pass after the upgrade.
  {
    const plCols = db.prepare('PRAGMA table_info(payment_links)').all().map((c) => c.name);
    if (!plCols.includes('lastPolledAt')) db.exec('ALTER TABLE payment_links ADD COLUMN lastPolledAt TEXT');
    // specs/emails/site-quote-email.md rule 14d — who minted the link: 'site-quote-mail' for the one the quote e-mail created (NULL otherwise).
    if (!plCols.includes('origin')) db.exec('ALTER TABLE payment_links ADD COLUMN origin TEXT');
  }

  // Provider-neutral payment links (specs/plugins/plugins-phase-3a-online-payment.md rules 6, 8, 20).
  require('../paymentLinksProviderMigration').migratePaymentLinksToProviders(db);

  // Installment plan of a direct reservation (specs/payments/direct-installments.md §5): payment_links type +
  // installmentId, the manual queue's occurrence key, the stay's installment aggregates.
  require('../installmentsMigration').migrateInstallmentsSchema(db);

  // specs/payments/quote-full-or-installments.md § 5 (lot 2): the `installment-deposit` link type and the home's devis payment events.
  require('../devisPaymentsMigration').runDevisPaymentsMigration(db);

  // One payment, several methods (specs/payments/mixed-method-payments.md §5): settlements, their tender lines, and
  // the stay's four split aggregates.
  require('../paymentSettlementsMigration').migratePaymentSettlementsSchema(db);

  // After the rebuild above (it drops the triggers): the v3.18 column names stay in step (rule 31 of
  // specs/hosting/self-update-and-releases.md — an automatic rollback runs the previous code on this schema).
  require('../paymentLinksProviderMigration').syncLegacyQontoColumns(db);
  require('../paymentLinksProviderMigration').migrateLinkLifecycleColumns(db);

  // payment_links has no foreign key (a rebuild of a table other code reads is not worth it): surface the
  // paid links whose stay was deleted, which are money records without a stay. Nothing is deleted.
  {
    const orphans = require('../../domains/payments/utils/paidPaymentLinks').countOrphanPaidLinks(db);
    if (orphans > 0) console.warn(`[integrity] ${orphans} lien(s) de paiement payé(s) sans séjour (supprimé avant le garde-fou) : conservés tels quels`);
  }

  // Bilingual templates (specs/emails/email-language-fr-en.md): optional English subject/body. Additive +
  // idempotent; must run BEFORE the seed so fresh installs insert the EN side too.
  {
    const etCols = db.prepare('PRAGMA table_info(email_templates)').all().map((c) => c.name);
    if (!etCols.includes('subjectEn')) db.exec('ALTER TABLE email_templates ADD COLUMN subjectEn TEXT');
    if (!etCols.includes('bodyEn'))    db.exec('ALTER TABLE email_templates ADD COLUMN bodyEn TEXT');
    // Scheduling anchor for listPending (specs/payments/online-payments-qonto.md §3.8): 'start' = legacy
    // startDate+dayOffset; 'validUntil' = devis validity date (deposit reminder). Existing rows → 'start'.
    if (!etCols.includes('anchor'))    db.exec("ALTER TABLE email_templates ADD COLUMN anchor TEXT NOT NULL DEFAULT 'start'");
  }

  const { ensureDefaultEmailTemplates } = require('../../domains/emails/models/defaultEmailTemplatesSeed');
  ensureDefaultEmailTemplates(db);
  db.ensureDefaultEmailTemplates = ensureDefaultEmailTemplates;

  // Content migration (specs/emails/email-language-fr-en.md §3 rule 6): backfill the shipped English subject/body
  // onto the two default reminders for installs seeded before the bilingual feature — ONLY when the EN
  // columns are still empty (operator EN edits + the French side are never touched). Idempotent.
  {
    const { DEFAULT_TEMPLATES } = require('../../domains/emails/utils/defaultEmailTemplatesRegistry');
    const upd = db.prepare(`
    UPDATE email_templates SET subjectEn = ?, bodyEn = ?, updatedAt = datetime('now')
     WHERE stableKey = ? AND (subjectEn IS NULL OR subjectEn = '') AND (bodyEn IS NULL OR bodyEn = '')
  `);
    for (const def of DEFAULT_TEMPLATES) {
      if (def.bodyEn) upd.run(def.subjectEn || '', def.bodyEn, def.stableKey);
    }
  }

  // Content migration (specs/emails/email-automation.md §3 rule 13): the shipped J-7 reminder gained
  // the {{propertyWithArticle}} token, but the seed is insert-only, so installs seeded before
  // the change still carry the old "séjour à {{propertyName}}" phrasing. Upgrade that exact
  // phrase to the article-aware token. Idempotent (the LIKE guard skips already-migrated rows)
  // and scoped to the shipped template; the plain "- Logement : {{propertyName}}" line is left
  // untouched. If the operator rewrote the body without that phrase, this is a no-op.
  db.prepare(`
  UPDATE email_templates
  SET subject   = REPLACE(subject, 'séjour à {{propertyName}}', 'séjour {{propertyWithArticle}}'),
      body      = REPLACE(body,    'séjour à {{propertyName}}', 'séjour {{propertyWithArticle}}'),
      updatedAt = datetime('now')
  WHERE stableKey = 'arrival_reminder_7d'
    AND (subject LIKE '%séjour à {{propertyName}}%' OR body LIKE '%séjour à {{propertyName}}%')
`).run();

  // Content migration (specs/emails/email-automation.md §3 rule 14): the shipped J-7 reminder now
  // signs with {{senderName}} (Settings → Envoi d'emails → "Nom expéditeur") instead of
  // {{companyName}}. Upgrade the seeded signature on installs created before the change.
  // Idempotent + scoped to the shipped template; operator templates keep {{companyName}}.
  db.prepare(`
  UPDATE email_templates
  SET body      = REPLACE(body, '{{companyName}}', '{{senderName}}'),
      updatedAt = datetime('now')
  WHERE stableKey = 'arrival_reminder_7d'
    AND body LIKE '%{{companyName}}%'
`).run();

  // Content migration (specs/emails/j1-linen-default-message.md §5): the J-1 reminder body was reworked
  // (linen-by-default "beds made" line, "Option(s) réservée(s)" rename, filtered options list). The
  // seed is insert-only, so replace the in-place body ONLY when it still equals the previously-shipped
  // J-1 body (operator edits are preserved). Idempotent: after the update the body no longer matches.
  {
    const PREVIOUS_J1_BODY = [
      'Bonjour {{clientFirstName}},',
      '',
      'C\'est avec grand plaisir que nous vous accueillons dès demain {{propertyWithArticle}} !',
      'Voici un dernier rappel avant votre arrivée.',
      '',
      'Votre séjour :',
      '- Logement : {{propertyName}}',
      '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
      '- Départ   : le {{endDate}} avant {{checkOutTime}}',
      '{{#if hasOptions}}- Options réservées : {{optionsList}}',
      '{{/if}}{{#if hasResources}}- Équipements réservés : {{resourcesList}}',
      '{{/if}}',
      '{{#if cautionNotReceived}}Pour finaliser votre arrivée, pensez à prévoir un chèque de caution de {{cautionAmount}} à nous remettre sur place.',
      '',
      '{{/if}}{{#if hasBedLinenOption}}{{else}}Le linge de lit n\'est pas inclus dans votre réservation : pensez à apporter le vôtre (draps, taies d\'oreiller). Vous pouvez aussi nous demander de l\'ajouter, avec plaisir.',
      '',
      '{{/if}}{{#if hasCleaningOption}}{{else}}Le ménage de fin de séjour n\'a pas été réservé : il reste à votre charge avant le départ. N\'hésitez pas si vous souhaitez l\'ajouter, nous nous en occupons volontiers.',
      '',
      '{{/if}}Nous restons à votre entière disposition d\'ici là — répondez simplement à cet email ou appelez-nous au {{companyPhone}}.',
      '',
      'Très belles vacances, et à demain !',
      '{{senderName}}',
    ].join('\n');
    const { ARRIVAL_REMINDER_1D_BODY } = require('../../domains/emails/utils/defaultEmailTemplatesRegistry');
    db.prepare(`
    UPDATE email_templates
       SET body = ?, updatedAt = datetime('now')
     WHERE stableKey = 'arrival_reminder_1d' AND body = ?
  `).run(ARRIVAL_REMINDER_1D_BODY, PREVIOUS_J1_BODY);
  }

  // Content migration (specs/emails/j2-email-coffee-and-sas-complement.md §5): the J-1 body gained an unpaid-complement
  // notice block. Same in-place upgrade discipline — replace only when the stored body still equals the
  // previous (linen-rework) shipped body. Runs after the linen migration above, so a body still on the
  // pre-linen version is first lifted to the linen version, then to this one on the next boot.
  {
    const PRE_COMPLEMENT_J1_BODY = [
      'Bonjour {{clientFirstName}},',
      '',
      'C\'est avec grand plaisir que nous vous accueillons dès demain {{propertyWithArticle}} !',
      'Voici un dernier rappel avant votre arrivée.',
      '',
      'Votre séjour :',
      '- Logement : {{propertyName}}',
      '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
      '- Départ   : le {{endDate}} avant {{checkOutTime}}',
      '{{#if hasReservedOptions}}- Option(s) réservée(s) : {{reservedOptionsList}}',
      '{{/if}}{{#if hasResources}}- Équipements réservés : {{resourcesList}}',
      '{{/if}}',
      '{{#if cautionNotReceived}}Pour finaliser votre arrivée, pensez à prévoir un chèque de caution de {{cautionAmount}} à nous remettre sur place.',
      '',
      '{{/if}}{{#if bedLinenProvidedByDefault}}Pour votre confort, les lits seront faits à votre arrivée.',
      '',
      '{{/if}}{{#if bedLinenBringYourOwn}}Le linge de lit n\'est pas inclus dans votre réservation : pensez à apporter le vôtre (draps, taies d\'oreiller). Vous pouvez aussi nous demander de l\'ajouter, avec plaisir.',
      '',
      '{{/if}}{{#if hasCleaningOption}}{{else}}Le ménage de fin de séjour n\'a pas été réservé : il reste à votre charge avant le départ. N\'hésitez pas si vous souhaitez l\'ajouter, nous nous en occupons volontiers.',
      '',
      '{{/if}}Nous restons à votre entière disposition d\'ici là — répondez simplement à cet email ou appelez-nous au {{companyPhone}}.',
      '',
      'Très belles vacances, et à demain !',
      '{{senderName}}',
    ].join('\n');
    const { ARRIVAL_REMINDER_1D_BODY } = require('../../domains/emails/utils/defaultEmailTemplatesRegistry');
    db.prepare(`
    UPDATE email_templates
       SET body = ?, updatedAt = datetime('now')
     WHERE stableKey = 'arrival_reminder_1d' AND body = ?
  `).run(ARRIVAL_REMINDER_1D_BODY, PRE_COMPLEMENT_J1_BODY);
  }

  // Content migration (specs/emails/j1-arrival-reminder-email.md): the arrival reminder moved from J-1 to J-2
  // and was fully rewritten (stay date instead of « demain », GPS line, nordic-bath gear/schedule block,
  // cleaning matched by option NAME). Adrien explicitly asked to OVERWRITE the row even if it was
  // personalised — so this is a one-shot FORCE-sync of name/subject/body (+ subjectEn/bodyEn) / dayOffset
  // to the registry def (sendMode + enabled are preserved). Runs once per version tag, AFTER the exact-match
  // chain above so it has the final say; guarded by the `migrations` table so a later operator edit is never
  // clobbered again. specs/emails/j2-email-coffee-and-sas-complement.md — bumped to `_v2` to re-propagate the new
  // coffee/capsule line + the now-synced English side to already-seeded rows.
  // specs/payments/payment-schedule-and-cancellation.md §3.7 rule 37 — the acompte reminder changes SCHEDULING
  // ANCHOR (devis validity → the reservation's own acompte deadline). The seed is insert-only, so an
  // already-seeded row would keep firing off `validUntil` — NULL on a reservation, i.e. never again.
  // One-shot force-sync of the contract + the copy; `enabled` is preserved.
  {
    const migrationName = 'deposit_reminder_anchor_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runDepositReminderAnchorMigration } = require('../migrateDepositReminderAnchor');
      const tx = db.transaction(() => {
        const { action } = runDepositReminderAnchorMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:deposit-reminder-anchor] ${action}`);
      });
      tx();
    }
  }

  // specs/payments/payment-schedule-and-cancellation.md rule 45 — the seeded dunning rows still carry
  // `sendMode = 'auto'` and would keep mailing guests after deploy. Force them to `manual`; nothing else
  // on the row is touched.
  {
    const migrationName = 'payment_templates_manual_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runPaymentTemplatesToManualMigration } = require('../migratePaymentTemplatesToManual');
      const tx = db.transaction(() => {
        const { action, changed } = runPaymentTemplatesToManualMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:payment-templates-manual] ${action} (${changed})`);
      });
      tx();
    }
  }

  // specs/emails/guest-email-texts-made-simple.md rule 43 (loop 2 r4, emails-e2) — the emails that leave only on an operator act show a fixed « Manuel »; a row switched to 'auto' before
  // that lock is put back, so the stored mode says what the page shows.
  {
    const migrationName = 'operator_act_templates_manual_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const tx = db.transaction(() => {
        // The three operator-act templates (guest-app gating §5: the plugin's key is never written in this file; the list has no import, so no boot cycle).
        const operatorActKeys = require('../../domains/emails/utils/emailTemplateLocks').OPERATOR_ACT_TEMPLATE_KEYS;
        const { changes } = db.prepare(`UPDATE email_templates SET sendMode = 'manual', updatedAt = datetime('now') WHERE stableKey IN (${operatorActKeys.map(() => '?').join(', ')}) AND sendMode = 'auto'`).run(...operatorActKeys);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:operator-act-templates-manual] ${changes}`);
      });
      tx();
    }
  }

  // specs/hosting/self-update-and-releases.md rule 43 — a rollback to v3.18.0 must not list the installment request
  // in its manual queue: the row leaves the `start` anchor that release reads.
  {
    const migrationName = 'installment_template_anchor_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runInstallmentTemplateAnchorMigration } = require('../migrateInstallmentTemplateAnchor');
      const tx = db.transaction(() => {
        const { action, changed } = runInstallmentTemplateAnchorMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:installment-template-anchor] ${action} (${changed})`);
      });
      tx();
    }
  }

  // specs/hosting/self-update-and-releases.md rule 43, reading of 2026-11-01 (audit R11 console N1) — the same for the
  // « Dates plus disponibles » notice: a rollback to v3.19.0 must not offer it for every arriving stay.
  {
    const migrationName = 'dates_unavailable_notice_anchor_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runDatesUnavailableNoticeAnchorMigration } = require('../migrateDatesUnavailableNoticeAnchor');
      const tx = db.transaction(() => {
        const { action, changed } = runDatesUnavailableNoticeAnchorMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:dates-unavailable-notice-anchor] ${action} (${changed})`);
      });
      tx();
    }
  }

  // specs/site/site-meal-portions.md rule 11 — website devis stored while a per-person card option's
  // quantity still meant SÉANCES. Any replay of those devis (PDF, payment link) now reads the quantity
  // as portions and would charge less than the accepted quote; aligning it on `billedUnits` keeps the
  // total exactly where it was.
  {
    const migrationName = 'meal_portion_quantities_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runMealPortionQuantitiesMigration } = require('../migrateMealPortionQuantities');
      const tx = db.transaction(() => {
        const { action, changed } = runMealPortionQuantitiesMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:meal-portion-quantities] ${action} (${changed})`);
      });
      tx();
    }
  }

  {
    const migrationName = 'arrival_reminder_j2_overwrite_v2';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runArrivalReminderJ2Migration } = require('../migrateArrivalReminderJ2');
      const tx = db.transaction(() => {
        const { action } = runArrivalReminderJ2Migration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:arrival-reminder-j2] ${action}`);
      });
      tx();
    }
  }

  // specs/payments/quote-full-or-installments.md rules 12-13 — the money templates gain the bank-transfer block, the site quote its two choices; only
  // a stored body still equal to the previous shipped copy is rewritten (the seed is insert-only).
  {
    const migrationName = 'quote_transfer_blocks_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runTransferBlocksMigration } = require('../migrateTransferBlocks');
      const tx = db.transaction(() => {
        const { action, updated } = runTransferBlocksMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:quote-transfer-blocks] ${action} (${updated.join(', ') || 'none'})`);
      });
      tx();
    }
  }

  // Content migration (specs/reservations/reservation-number-and-search.md §4): the J-7 and J-2 reminders now recall
  // the reservation number in the stay recap. The seed is insert-only and the J-2 force-overwrite already
  // ran (guarded), so reach already-seeded rows with a targeted, idempotent REPLACE — insert the gated
  // `{{#if hasReservationNumber}}` line between the recap header and "- Logement". Idempotent (skipped once
  // the token is present); a no-op when the operator rewrote the recap header (the anchor won't match).
  require('../reservationNumberRecapMigration').addReservationNumberToRecaps(db);

  // Backfill reservation numbers (specs/reservations/reservation-number-and-search.md §5). Existing reservations
  // predate the `reservationNumber` column, so give each one a number once — grouped by the month of
  // its createdAt, sequential within the month. Guarded by the `migrations` table; idempotent anyway
  // (only NULL/empty rows are filled). Devis are untouched.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'reservation_number_backfill_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { backfillReservationNumbers } = require('../../domains/reservations/utils/reservationNumber');
      const tx = db.transaction(() => {
        const assigned = backfillReservationNumbers(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:reservation-number-backfill] assigned ${assigned} number(s)`);
      });
      tx();
    }
  }

  // Drop the separators from reservation numbers (specs/reservations/reservation-number-and-search.md §3): the format
  // changed from `AAAA-MM-###` to `AAAAMM###`. Reformat ONLY values still in the original hyphenated shape;
  // operator-customised / non-conforming numbers are left as-is. Guarded once; collision-safe.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'reservation_number_drop_hyphens_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { dehyphenateReservationNumbers } = require('../../domains/reservations/utils/reservationNumber');
      const tx = db.transaction(() => {
        const reformatted = dehyphenateReservationNumbers(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:reservation-number-drop-hyphens] reformatted ${reformatted} number(s)`);
      });
      tx();
    }
  }

  // Repair the stays left without a number (specs/reservations/reservation-number-and-search.md rule 14): until rule 13,
  // a cancellation could make the generator hand out a number already taken, and the failed creation left
  // its row behind. Each one gets a number now and is listed in the boot log — a ghost cannot be told from
  // a real stay by the data, so nothing is deleted. Guarded once; idempotent anyway.
  // Rule 15 — the repair also stamps `numberRepairedAt`, which keeps the stay on the dashboard « À
  // vérifier » card until the operator has looked at it: nobody reads the boot log.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const resCols = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
    if (!resCols.includes('numberRepairedAt')) db.exec('ALTER TABLE reservations ADD COLUMN numberRepairedAt TEXT');
    const migrationName = 'reservation_number_repair_numberless_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { repairNumberlessReservations } = require('../../domains/reservations/utils/reservationNumber');
      const tx = db.transaction(() => {
        const repaired = repairNumberlessReservations(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        console.log(`[migration:reservation-number-repair] numbered ${repaired.length} reservation(s) left without a number`);
        for (const r of repaired) {
          console.log(`[migration:reservation-number-repair] reservation ${r.id} → ${r.reservationNumber} (property ${r.propertyId}, ${r.startDate} → ${r.endDate}) — check it is a real stay`);
        }
      });
      tx();
    }
  }
}

module.exports = { run: runEmailAutomation };
