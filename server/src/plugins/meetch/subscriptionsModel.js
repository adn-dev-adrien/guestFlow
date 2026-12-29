/**
 * Meetch subscription jobs + premium cache (specs/plugins/meetch-cancellation-insurance.md §5).
 *
 * One job per (reservation, environment); statuses pending | active | failed | cancelled. `failed` means « the last
 * attempt failed »: a transient failure keeps being retried on the back-off ladder, a refused one waits for the
 * operator. An `active` job whose dates or amount changed carries its own sync failure in
 * `lastError` / `errorKind = 'dates'` or `'amount'`. Whether the money is in hand (rule 38) is judged in `funding.js`. Core data is read through the published `read_*` views only.
 */

// Back-off after a failed attempt № n: 5 min, 30 min, 2 h, then every 6 h (rule 16).
const RETRY_DELAYS_MS = [5 * 60 * 1000, 30 * 60 * 1000, 2 * 60 * 60 * 1000];
const RETRY_STEADY_MS = 6 * 60 * 60 * 1000;

const retryDelayMs = (attempts) => RETRY_DELAYS_MS[attempts - 1] || RETRY_STEADY_MS;

// The stay money is engaged: an installment of a plan paid, an acompte collected, or no acompte to collect (switched off on the stay, or a 0 € acompte) and the solde paid.
const MONEY_ENGAGED = '(COALESCE(r.installmentsPaidAmount, 0) > 0 OR r.depositPaid = 1 OR (r.balancePaid = 1 AND (r.depositDisabled = 1 OR COALESCE(r.depositAmount, 0) <= 0)))';

// A line priced 0 is sold only when flagged « offert » (rule 14): a 0 left by a pricing fallback is not a sale.
const HAS_INSURANCE_LINE = `EXISTS (
  SELECT 1 FROM read_reservation_options ro
  JOIN read_options o ON o.id = ro.optionId
  WHERE ro.reservationId = r.id AND o.isCancellationInsurance = 1
    AND (ro.offered = 1 OR ro.totalPrice > 0)
)`;

function buildModel(database) {
  const findByReservation = database.prepare('SELECT * FROM meetch_subscriptions WHERE reservationId = ? AND environment = ?');

  return {
    getByReservationId(reservationId, environment) {
      return findByReservation.get(Number(reservationId), String(environment)) || null;
    },

    // Whether the stay's money is engaged (the same MONEY_ENGAGED the scan reads).
    isMoneyEngaged(reservationId) {
      return Boolean(database.prepare(`SELECT 1 FROM read_reservations r WHERE r.id = ? AND ${MONEY_ENGAGED}`).get(Number(reservationId)));
    },

    // Whether `soldAt` is no earlier than the first trace of Meetch pricing or subscribing in this instance's own tables (first job, or earliest cached premium).
    // shortcut: a refreshed cache row moves its fetchedAt forward, so the first trace can be later than the real connection; no connection date is stored, add one if a missed alarm matters.
    soldWhileLive(soldAt) {
      return Boolean(database.prepare(`
        SELECT 1 FROM (SELECT MIN(t) AS t FROM (SELECT datetime(createdAt) AS t FROM meetch_subscriptions UNION ALL SELECT datetime(fetchedAt) FROM meetch_price_cache))
        WHERE t IS NOT NULL AND datetime(?) >= t
      `).get(String(soldAt)));
    },

    // Direct, live, not-started, insured reservations with no job yet. The platform filter (isDirectChannel) and the
    // money in hand (rule 38) are applied by the caller in JS.
    findCandidatesWithoutJob(environment, today) {
      return database.prepare(`
        SELECT r.id, r.platform, r.startDate, r.endDate, r.clientId FROM read_reservations r
        WHERE r.kind = 'reservation' AND r.startDate > ? AND ${HAS_INSURANCE_LINE}
          AND NOT EXISTS (SELECT 1 FROM meetch_subscriptions ms WHERE ms.reservationId = r.id AND ms.environment = ?)
        ORDER BY r.id
      `).all(String(today), String(environment));
    },

    // Not-yet-active jobs; `eligible` = the stay itself still qualifies, the money being judged by the caller.
    listOpenJobs(environment, today) {
      return database.prepare(`
        SELECT ms.id, ms.reservationId, (r.kind = 'reservation' AND r.startDate > ? AND ${HAS_INSURANCE_LINE}) AS eligible
        FROM meetch_subscriptions ms
        JOIN read_reservations r ON r.id = ms.reservationId
        WHERE ms.environment = ? AND ms.status IN ('pending', 'failed')
      `).all(String(today), String(environment));
    },

    // A `refused` job waits for the operator: only pending and transient failures are due.
    listDue(environment, nowIso) {
      return database.prepare(`
        SELECT * FROM meetch_subscriptions
        WHERE environment = ? AND (status = 'pending' OR (status = 'failed' AND COALESCE(errorKind, '') != 'refused'))
          AND (nextAttemptAt IS NULL OR nextAttemptAt <= ?)
        ORDER BY id
      `).all(String(environment), String(nowIso));
    },

    // Active policies of live stays due for a sync: the caller compares dates and amount with what was sent (rules 18, 33).
    listActiveDue(environment, nowIso) {
      return database.prepare(`
        SELECT ms.*, r.startDate AS stayStart, r.endDate AS stayEnd, ${HAS_INSURANCE_LINE} AS insured
        FROM meetch_subscriptions ms
        JOIN read_reservations r ON r.id = ms.reservationId
        WHERE ms.environment = ? AND ms.status = 'active' AND r.kind = 'reservation' AND ms.meetchReference IS NOT NULL
          AND (ms.nextAttemptAt IS NULL OR ms.nextAttemptAt <= ?)
        ORDER BY ms.id
      `).all(String(environment), String(nowIso));
    },

    enqueue(reservationId, environment) {
      database.prepare(`
        INSERT INTO meetch_subscriptions (reservationId, environment) VALUES (?, ?)
        ON CONFLICT(reservationId, environment) DO NOTHING
      `).run(Number(reservationId), String(environment));
      return this.getByReservationId(reservationId, environment);
    },

    markActive(id, { reference, insuredAmount, premiumAmount, premiumTaxes, billedAmount, startDate, endDate }) {
      database.prepare(`
        UPDATE meetch_subscriptions
        SET status = 'active', meetchReference = ?, insuredAmount = ?, premiumAmount = ?, premiumTaxes = ?, billedAmount = ?,
            sentStartDate = ?, sentEndDate = ?, attempts = 0, lastError = NULL, errorKind = NULL, nextAttemptAt = NULL,
            updatedAt = datetime('now')
        WHERE id = ?
      `).run(String(reference), insuredAmount ?? null, premiumAmount ?? null, premiumTaxes ?? null, billedAmount ?? null, startDate ?? null, endDate ?? null, Number(id));
    },

    markSynced(id, { startDate, endDate, insuredAmount, premiumAmount, premiumTaxes, billedAmount }) {
      database.prepare(`
        UPDATE meetch_subscriptions
        SET sentStartDate = ?, sentEndDate = ?, insuredAmount = ?, premiumAmount = ?, premiumTaxes = ?, billedAmount = ?,
            attempts = 0, lastError = NULL, errorKind = NULL, nextAttemptAt = NULL, updatedAt = datetime('now')
        WHERE id = ?
      `).run(startDate, endDate, insuredAmount ?? null, premiumAmount ?? null, premiumTaxes ?? null, billedAmount ?? null, Number(id));
    },

    // Active policies whose tax Meetch has not stated yet, until the stay ends (rule 39).
    listWithoutTaxes(environment, today) {
      return database.prepare(`
        SELECT ms.id, ms.reservationId, ms.insuredAmount, ms.premiumAmount FROM meetch_subscriptions ms
        JOIN read_reservations r ON r.id = ms.reservationId
        WHERE ms.environment = ? AND ms.status = 'active' AND ms.premiumTaxes IS NULL AND ms.insuredAmount > 0
          AND ms.premiumAmount IS NOT NULL AND r.endDate >= ?
        ORDER BY ms.id
      `).all(String(environment), String(today));
    },

    setPremiumTaxes(id, taxes) {
      database.prepare("UPDATE meetch_subscriptions SET premiumTaxes = ?, updatedAt = datetime('now') WHERE id = ?").run(Number(taxes), Number(id));
    },

    // The stay is back to what Meetch holds: a failure of an earlier send no longer says anything.
    clearSyncError(id) {
      database.prepare(`
        UPDATE meetch_subscriptions SET attempts = 0, lastError = NULL, errorKind = NULL, nextAttemptAt = NULL, updatedAt = datetime('now')
        WHERE id = ? AND status = 'active'
      `).run(Number(id));
    },

    markRefundableSent(id, amount, iso) {
      database.prepare("UPDATE meetch_subscriptions SET sentRefundableAmount = ?, sentRefundableAt = ?, updatedAt = datetime('now') WHERE id = ?")
        .run(Number(amount), String(iso), Number(id));
    },

    wasReminded(reservationId, environment) {
      return Boolean(database.prepare('SELECT 1 FROM meetch_reminders WHERE reservationId = ? AND environment = ?').get(Number(reservationId), String(environment)));
    },

    markReminded(reservationId, environment, iso) {
      database.prepare('INSERT OR IGNORE INTO meetch_reminders (reservationId, environment, notifiedAt) VALUES (?, ?, ?)')
        .run(Number(reservationId), String(environment), String(iso));
    },

    // A failed attempt: `failed` with a next attempt on the ladder, except a refusal (operator act) which has none.
    // On an active job (date sync) the status stays `active`.
    markFailedAttempt(id, { error, errorKind, nowMs }) {
      const row = database.prepare('SELECT attempts, status FROM meetch_subscriptions WHERE id = ?').get(Number(id));
      const attempts = (row ? Number(row.attempts) : 0) + 1;
      const next = errorKind === 'refused' ? null : new Date(nowMs + retryDelayMs(attempts)).toISOString();
      const status = row && row.status === 'active' ? 'active' : 'failed';
      database.prepare(`
        UPDATE meetch_subscriptions
        SET status = ?, attempts = ?, nextAttemptAt = ?, lastError = ?, errorKind = ?, updatedAt = datetime('now')
        WHERE id = ?
      `).run(status, attempts, next, String(error || ''), errorKind || null, Number(id));
      return { attempts, nextAttemptAt: next };
    },

    markCancelled(id) {
      database.prepare("UPDATE meetch_subscriptions SET status = 'cancelled', nextAttemptAt = NULL, updatedAt = datetime('now') WHERE id = ?").run(Number(id));
    },

    dropPending(id) {
      database.prepare("DELETE FROM meetch_subscriptions WHERE id = ? AND status IN ('pending', 'failed')").run(Number(id));
    },

    // « Réessayer maintenant »: due now, and a refused job is retried too.
    makeDue(id) {
      database.prepare(`
        UPDATE meetch_subscriptions SET nextAttemptAt = NULL, errorKind = CASE WHEN errorKind = 'refused' THEN 'transient' ELSE errorKind END,
          updatedAt = datetime('now')
        WHERE id = ? AND status IN ('pending', 'failed', 'active')
      `).run(Number(id));
    },

    touchNotifiedAt(id, iso) {
      database.prepare('UPDATE meetch_subscriptions SET lastNotifiedAt = ? WHERE id = ?').run(String(iso), Number(id));
    },

    counters(environment) {
      const rows = database.prepare('SELECT status, COUNT(*) AS n FROM meetch_subscriptions WHERE environment = ? GROUP BY status').all(String(environment));
      const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
      return { pending: by.pending || 0, failed: by.failed || 0, active: by.active || 0, cancelled: by.cancelled || 0 };
    },

    // ----- premium cache -----

    getCachedPremium(environment, productId, amountCents) {
      return database.prepare(
        'SELECT premium, fetchedAt FROM meetch_price_cache WHERE environment = ? AND productId = ? AND amountCents = ?'
      ).get(String(environment), String(productId), Number(amountCents)) || null;
    },

    storePremium(environment, productId, amountCents, premium, fetchedAtIso) {
      database.prepare(`
        INSERT INTO meetch_price_cache (environment, productId, amountCents, premium, fetchedAt) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(environment, productId, amountCents) DO UPDATE SET premium = excluded.premium, fetchedAt = excluded.fetchedAt
      `).run(String(environment), String(productId), Number(amountCents), Number(premium), String(fetchedAtIso));
    },
  };
}

module.exports = { buildModel, retryDelayMs, RETRY_STEADY_MS };
