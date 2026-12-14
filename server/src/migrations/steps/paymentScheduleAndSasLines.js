/**
 * Payment schedule and cancellation policy one-shots, and the lines a plugin bills from the SAS.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runPaymentScheduleAndSasLines(db) {
  // ---------- PAYMENT SCHEDULE & CANCELLATION ----------
  // specs/payments/payment-schedule-and-cancellation.md §5. The acompte stops being derived from the arrival
  // date (`depositDaysBefore`) and becomes due `depositDueDays` after the BOOKING; the solde moves to
  // 30 days before arrival; an unpaid solde may cost the stay `cancelAfterBalanceDueDays` later.
  // Reservations gain a cancellation state — `kind` walks 'reservation' → 'cancelled', which removes
  // the row from every operational read at once (they all filter kind = 'reservation') while keeping
  // its booked encaissements visible to accounting.
  {
    const propCols = db.prepare('PRAGMA table_info(properties)').all().map((c) => c.name);
    const tryAddProp = (col, sql) => { if (!propCols.includes(col)) db.exec(sql); };
    tryAddProp('depositDueDays', 'ALTER TABLE properties ADD COLUMN depositDueDays INTEGER NOT NULL DEFAULT 7');
    tryAddProp('cancelAfterBalanceDueDays', 'ALTER TABLE properties ADD COLUMN cancelAfterBalanceDueDays INTEGER NOT NULL DEFAULT 7');

    const resCols = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
    const tryAddRes = (col, sql) => { if (!resCols.includes(col)) db.exec(sql); };
    tryAddRes('cancelledAt', 'ALTER TABLE reservations ADD COLUMN cancelledAt TEXT');
    tryAddRes('cancellationReason', 'ALTER TABLE reservations ADD COLUMN cancellationReason TEXT');
    tryAddRes('cancelledBy', 'ALTER TABLE reservations ADD COLUMN cancelledBy INTEGER');
    tryAddRes('paymentAlertSnoozedUntil', 'ALTER TABLE reservations ADD COLUMN paymentAlertSnoozedUntil TEXT');
    // specs/planning/calendar-property-parity.md rule 22 — a duplicate set aside keeps who it duplicates and why.
    tryAddRes('supersededAt', 'ALTER TABLE reservations ADD COLUMN supersededAt TEXT');
    tryAddRes('supersededByReservationId', 'ALTER TABLE reservations ADD COLUMN supersededByReservationId INTEGER');
    tryAddRes('supersededReason', 'ALTER TABLE reservations ADD COLUMN supersededReason TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_cancelled ON reservations(cancelledAt)');

    // specs/payments/reservation-refunds.md rule 6 reading of 2026-11-02 (review of PR #929) — whether a refund was recorded on a
    // stay already cancelled: the order of the two, which `createdAt` and `cancelledAt` only know to the second. Older
    // rows stay NULL and read the clock.
    const refundCols = db.prepare('PRAGMA table_info(reservation_refunds)').all().map((c) => c.name);
    if (refundCols.length > 0 && !refundCols.includes('afterCancellation')) {
      db.exec('ALTER TABLE reservation_refunds ADD COLUMN afterCancellation INTEGER');
    }

    const compCols = db.prepare('PRAGMA table_info(cancellation_compensations)').all().map((c) => c.name);
    if (!compCols.includes('origin')) {
      db.exec("ALTER TABLE cancellation_compensations ADD COLUMN origin TEXT NOT NULL DEFAULT 'platform'");
    }

    if (process.env.SKIP_MIGRATIONS !== 'true') {
      // One-shot: raise the solde deadline to the new 30-day policy. Guarded by `migrations` so an
      // operator who later chooses another value is never overwritten at the next boot.
      const balanceMigration = 'balance_days_before_30_v1';
      if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(balanceMigration)) {
        const changed = db.prepare('UPDATE properties SET balanceDaysBefore = 30 WHERE balanceDaysBefore IS NULL OR balanceDaysBefore < 30').run().changes;
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(balanceMigration);
        if (changed > 0) console.log(`[migration:balance-days-before-30] updated ${changed} property/properties`);
      }
      // `depositDaysBefore` has no reader left (the acompte is anchored on the booking date now).
      // Dropped inside a try/catch: an older SQLite without ALTER TABLE DROP COLUMN simply keeps a
      // dead column, which nothing reads.
      if (propCols.includes('depositDaysBefore')) {
        try { db.exec('ALTER TABLE properties DROP COLUMN depositDaysBefore'); }
        catch (err) { console.warn('[migration:deposit-days-before] column left in place:', err.message); }
      }
    }
  }

  // ---------- SAS LINES A PLUGIN BILLS ----------
  // specs/plugins/plugins-phase-3c-hourly-resources.md rules 6–7 and §5. A custom line the arrival SAS writes
  // for a plugin (the evening supplement of an hourly resource) carries `<pluginId>:<key>`, so the
  // dialog never takes it for one of its own and a re-commit replaces it. NULL on every other line.
  {
    const rcoCols = db.prepare('PRAGMA table_info(reservation_custom_options)').all().map((c) => c.name);
    if (!rcoCols.includes('sasLineKey')) db.exec('ALTER TABLE reservation_custom_options ADD COLUMN sasLineKey TEXT');
  }
}

module.exports = { run: runPaymentScheduleAndSasLines };
