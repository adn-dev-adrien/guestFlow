/**
 * Rule 39 — the distributor's commission on each policy, as dated movements for the accounting export.
 *
 * What a policy earns is compared with what its movements already add up to; a difference is one more movement, dated the
 * day it is seen: a month already exported never moves. Production only. The rate of a policy is the one of its first
 * movement: a new rate applies to the policies bought after it.
 */

const sdk = require('../sdk');

/** The commission on a premium, in cents: a percentage of the premium excluding tax. Null while the tax or the rate is unknown. */
function commissionCentsOf({ premiumAmount, premiumTaxes }, ratePercent) {
  if (premiumAmount == null || premiumTaxes == null || ratePercent == null) return null;
  const { toCents } = sdk.coreModule('money');
  return Math.round(((toCents(premiumAmount) - toCents(premiumTaxes)) * Number(ratePercent)) / 100);
}

function createCommissions(database) {
  return {
    /** Books what is missing on every production policy; answers the number of movements written. */
    book({ ratePercent, now = new Date() }) {
      const policies = database.prepare(`
        SELECT s.reservationId, s.meetchReference, s.status, s.premiumAmount, s.premiumTaxes,
          (SELECT SUM(amountCents) FROM meetch_commissions c WHERE c.meetchReference = s.meetchReference) AS bookedCents,
          (SELECT ratePercent FROM meetch_commissions c WHERE c.meetchReference = s.meetchReference ORDER BY id LIMIT 1) AS bookedRate
        FROM meetch_subscriptions s
        WHERE s.environment = 'production' AND s.meetchReference IS NOT NULL AND s.status IN ('active', 'cancelled')
        ORDER BY s.id
      `).all();
      const insert = database.prepare('INSERT INTO meetch_commissions (reservationId, meetchReference, date, amountCents, ratePercent) VALUES (?, ?, ?, ?, ?)');
      let written = 0;
      for (const policy of policies) {
        const rate = policy.bookedRate ?? ratePercent;
        const earned = policy.status === 'cancelled' ? 0 : commissionCentsOf(policy, rate);
        const missing = earned === null ? 0 : earned - Number(policy.bookedCents || 0);
        if (missing === 0) continue;
        insert.run(policy.reservationId, policy.meetchReference, sdk.coreModule('localDate').localIsoDate(now), missing, rate);
        written += 1;
      }
      return written;
    },

    /** The movements of a window as journal entries (`ctx.journalEntries`); the stay and its guest are read live, a deleted stay keeps its entry. */
    journal({ from, to }) {
      const entries = database.prepare(`
        SELECT m.id, m.date, m.amountCents, m.meetchReference, r.id AS reservationId, c.firstName, c.lastName, s.premiumAmount, s.status
        FROM meetch_commissions m
        LEFT JOIN meetch_subscriptions s ON s.meetchReference = m.meetchReference AND s.environment = 'production'
        LEFT JOIN read_reservations r ON r.id = m.reservationId
        LEFT JOIN read_clients c ON c.id = r.clientId
        WHERE m.date >= ? AND m.date <= ? ORDER BY m.date, m.id
      `).all(from, to).map((row) => ({
        kind: 'insuranceCommission', id: row.id, date: row.date, amountCents: row.amountCents, reference: row.meetchReference,
        reservationId: row.reservationId, client: { firstName: row.firstName || '', lastName: row.lastName || '' },
        premiumCents: row.premiumAmount == null ? null : sdk.coreModule('money').toCents(row.premiumAmount), cancelled: row.status === 'cancelled',
      }));
      return { entries };
    },
  };
}

module.exports = { createCommissions, commissionCentsOf };
