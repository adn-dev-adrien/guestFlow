/**
 * The guest e-mail sequence ledger, its J-7 / J-2 template lines and the social links migration.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runGuestEmailSequence(db) {
  // specs/emails/guest-email-sequence.md §5 — the send ledger of the guest email sequence, and the data its
  // emails read. The ledger is NOT email_log: email_log is purged 3 days after arrival, the ledger never
  // is, and its UNIQUE dedupKey is what makes a second send impossible (rules 11-12).
  require('../../domains/emails/utils/guestEmailSequenceSchema').applyGuestEmailSequenceSchema(db);
  // One-shot: rewrite the confirmation / J-7 / J-2 bodies (Adrien validated the new copy and asked to
  // overwrite), then seed the ledger from every sequence email already sent so none leaves twice.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'guest_email_sequence_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runGuestEmailSequenceMigration } = require('../migrateGuestEmailSequence');
      const tx = db.transaction(() => {
        const result = runGuestEmailSequenceMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return result;
      });
      const { templatesSynced, ledgerBackfilled } = tx();
      console.log(`[migration:guest-email-sequence] ${templatesSynced} template(s) rewritten, ${ledgerBackfilled} past send(s) copied to the ledger`);
    }
  }

  // Idempotent (loop R2, RR2-18): a stored J-7 reminder never calls the bath session « offerte » (guest-email-sequence rule 38).
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const rewritten = require('../migrateJ7BathLine').runJ7BathLineMigration(db);
    if (rewritten) console.log('[migration:j7-bath-line] the J-7 reminder no longer says « offerte »');
  }

  // One-shot (specs/sas/arrival-sas-rework.md rule 18): the stored J-7 that still carries the long stay-app paragraph gets the three short lines in its place.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'j7_stay_app_line_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { runJ7StayAppLineMigration } = require('../migrateJ7StayAppLine');
      const rewritten = db.transaction(() => {
        const count = runJ7StayAppLineMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return count;
      })();
      console.log(`[migration:j7-stay-app-line] ${rewritten} template(s) rewritten`);
    }
  }

  // One-shot (specs/guest-app/guest-app-arrival-time.md rule 29): a stored J-2 holding the former « répondez à ce mail » sentence exactly gets the app's block in its place.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'j2_arrival_time_line_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { runJ2ArrivalTimeLineMigration } = require('../migrateJ2ArrivalTimeLine');
      const rewritten = db.transaction(() => {
        const count = runJ2ArrivalTimeLineMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return count;
      })();
      console.log(`[migration:j2-arrival-time-line] ${rewritten} template(s) rewritten`);
    }
  }

  // One-shot (specs/guest-app/guest-app-arrival-time.md rule 29bis): a J-2 rewritten by hand keeps its own hour sentence for a stay without the app.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'j2_custom_arrival_time_line_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { runJ2CustomArrivalTimeLineMigration } = require('../migrateJ2CustomArrivalTimeLine');
      const rewritten = db.transaction(() => {
        const count = runJ2CustomArrivalTimeLineMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return count;
      })();
      console.log(`[migration:j2-custom-arrival-time-line] ${rewritten} template(s) rewritten`);
    }
  }

  // One-shot (specs/guest-app/guest-app-come-to-estate.md rule 16): a stored J-2 gets the route line under its address. Marked, so a block the operator deletes later is not put back.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'j2_route_line_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { runJ2RouteLineMigration } = require('../migrateJ2RouteLine');
      const rewritten = db.transaction(() => {
        const count = runJ2RouteLineMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return count;
      })();
      console.log(`[migration:j2-route-line] ${rewritten} template(s) rewritten`);
    }
  }

  // One-shot (specs/settings/settings-input-guards.md rule 41): the Instagram URL becomes the first social link.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const { migrateSocialLinks } = require('../socialLinksMigration');
    const { action } = migrateSocialLinks(db);
    if (action === 'copied') console.log('[migration:social-links] Instagram URL copied to the social links');
  }

  // One-shot (2026-10-27 spec review): a name holding its own article takes it, confirmed — properties
  // created from the property page were stored « au » (specs/emails/guest-email-texts-made-simple.md rule 30).
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'property_own_article_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { repairPropertyOwnArticles } = require('../propertyOwnArticleRepair');
      const repaired = db.transaction(() => {
        const n = repairPropertyOwnArticles(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return n;
      })();
      if (repaired) console.log(`[migration:property-own-article] ${repaired} property article(s) corrected`);
    }
  }
}

module.exports = { run: runGuestEmailSequence };
