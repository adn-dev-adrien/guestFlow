/**
 * What the sales of cancellation insurance earn over a window (specs/accounting/finance-insurance-commission.md rules 2-6): the commissions the live
 * insurance plugin books, read from its own journal entries, so the Suivi financier and the accounting export agree. Shown, never added to the revenue.
 *
 *   read({ from, to, propertyId }) → { amount, count, rows } or null when no live plugin earns commissions
 */

const { listKind } = require('../../payments/utils/pluginJournalEntries');
const { dateLabel } = require('../utils/cashProjection');
const { fromCentsRounded: euros } = require('../../../shared/money');

const money = (cents) => `${euros(cents).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

function buildModel(database) {
  return {
    read({ from, to, propertyId = null }) {
      const entries = listKind('insuranceCommission', { from, to });
      if (!entries) return null;
      const stayOf = database.prepare('SELECT propertyId, reservationNumber, kind FROM read_reservations WHERE id = ?');
      const policies = new Map();
      for (const e of entries) {
        const stay = e.reservationId ? stayOf.get(e.reservationId) : null;
        if (propertyId && (!stay || Number(stay.propertyId) !== Number(propertyId))) continue;
        const key = `${e.pluginId}:${e.reference}`;
        const policy = policies.get(key) || { entry: e, stay, date: e.date, cents: 0 };
        policy.cents += e.amountCents;
        if (e.date > policy.date) policy.date = e.date;
        policies.set(key, policy);
      }
      const rows = [...policies.values()].map(({ entry, stay, date, cents }) => ({
        reservationId: stay ? entry.reservationId : null,
        ref: entry.reference,
        date,
        dateLabel: dateLabel(date),
        refLabel: stay ? (stay.reservationNumber ? `Résa ${stay.reservationNumber}` : 'Résa') : `Police ${entry.reference}`,
        clientName: [entry.client?.firstName, entry.client?.lastName].filter(Boolean).join(' '),
        nature: [
          entry.premiumCents == null ? 'Commission' : `Prime ${money(entry.premiumCents)}`,
          entry.cancelled && 'police annulée',
          stay && stay.kind === 'cancelled' && 'séjour annulé',
        ].filter(Boolean).join(' · '),
        amount: euros(cents),
        cents,
      })).sort((a, b) => b.date.localeCompare(a.date) || a.ref.localeCompare(b.ref));
      return {
        amount: euros(rows.reduce((n, row) => n + row.cents, 0)),
        count: rows.filter((row) => row.cents > 0).length,
        rows: rows.map(({ cents, ...row }) => row),
      };
    },
  };
}

module.exports = { buildModel };
