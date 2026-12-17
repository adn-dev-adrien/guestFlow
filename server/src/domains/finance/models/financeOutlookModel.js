/**
 * Finance — outlook: booking pace, the projection by a target date and the day-of-operations view (what is
 * due, late, upcoming). Built by `financeModel.js` on the shared model context.
 */

const calendarPort = require('../ports/calendar');
const { settleAllOf } = require('../utils/settleAll');
const { computePaymentStatus, round2 } = require('../../pricing/utils/paymentStatus');
const { isSettled, remainingToPay, comptaCollected, platformPenalty } = require('../../pricing/utils/reservationSettlement');
const { platformDisplayName } = require('../../../shared/attributionChannel');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { DEFAULT_PAYOUT_DUE_DAYS, normalizePayoutDueDays } = require('../../../shared/platformPayout');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const { installmentLabel } = require('../../pricing/utils/installmentPlan');
const installmentPlan = require('../../pricing/utils/installmentPlan');
const { bookingDayOf } = require('../../settings/utils/vatRegime');
const { paceStartOf } = require('../utils/bookingPace');
const { todayIso, nightsBetween, totalSejour } = require('./financeReadHelpers');

const UPCOMING_PER_PROPERTY = 5;

function buildFinanceOutlook(ctx) {
  const { hasReservationColumn, ATTRIBUTION_DATE_SQL, REFUND_COLS, scopeSql, database } = ctx;
  // The platform's payout delay, read once per channel and request (specs/platforms/platform-payout-due-date.md).
  const payoutDueDaysOf = (() => {
    const cache = new Map();
    return (platform) => {
      const key = String(platform || '').toLowerCase();
      if (!cache.has(key)) {
        try {
          cache.set(key, calendarPort.getPayoutDueDaysIn(database, platform));
        } catch {
          cache.set(key, DEFAULT_PAYOUT_DUE_DAYS);
        }
      }
      return cache.get(key);
    };
  })();

  // specs/accounting/finance-dashboard-redesign.md rule 34 — what a stay has overdue, as a row of « En retard »,
  // or null. Each row lists its overdue elements (`overdueItems`) ready to render; `paidField` names the
  // payment flag « Marquer payé » ticks for that element, and nothing else (rule 38).
  function overdueOf(r, today, lateInstallments = []) {
    if (r.settled) return null;
    if (isDirectChannel(r.platform)) {
      const overdueItems = [];
      if (r.depositOverdue) overdueItems.push({ kind: 'deposit', paidField: 'depositPaid', label: 'Acompte', amount: round2(r.depositAmount), dueDate: r.depositDueDate });
      if (r.balanceOverdue) overdueItems.push({ kind: 'balance', paidField: 'balancePaid', label: 'Solde', amount: round2(r.balanceAmount), dueDate: r.balanceDueDate });
      // An installment « En retard » on the fiche is late here too (specs/payments/direct-installments.md rule 14):
      // the plan replaces the acompte and the solde, so without it such a stay was never late. It has no
      // payment flag: « Marquer payé » records it through its own endpoint (`installmentId`).
      for (const i of lateInstallments) {
        overdueItems.push({ kind: `installment:${i.id}`, installmentId: i.id, paidField: null, label: installmentLabel(i.number, i.count, { stay: r }), amount: round2(Number(i.amountCents) / 100), dueDate: i.dueDate });
      }
      if (overdueItems.length === 0) return null;
      const dueDates = overdueItems.map((item) => item.dueDate).filter(Boolean).sort();
      return {
        ...r,
        isOverdue: true,
        payoutOverdue: false,
        overdueAmount: round2(overdueItems.reduce((sum, item) => sum + item.amount, 0)),
        oldestDueDate: dueDates[0] || null,
        overdueItems,
      };
    }
    const balance = round2(r.balanceAmount);
    if (!(balance > 0) || r.balancePaid || !(r.endDate < today)) return null;
    const dueDate = addDaysToIsoDate(r.endDate, normalizePayoutDueDays(payoutDueDaysOf(r.platform)));
    if (!dueDate || dueDate >= today) return null;
    // specs/accounting/finance-dashboard-redesign.md rule 41 — the platform owes its payout, not what the guest paid it: the solde net of the
    // platform's commission, the solde part of what « À encaisser » counts (`remainingToPay` adds the compléments).
    const payout = round2(Math.max(0, balance - Number(r.platformCommissionAmount || 0) - platformPenalty(r)));
    // Rule 41 — a commission that eats the whole solde leaves nothing to wait for.
    if (!(payout > 0)) return null;
    return {
      ...r,
      isOverdue: true,
      depositOverdue: false,
      balanceOverdue: true,
      payoutOverdue: true,
      overdueAmount: payout,
      oldestDueDate: dueDate,
      overdueItems: [{ kind: 'payout', paidField: 'balancePaid', label: `Versement ${platformDisplayName(r.platform)}`, amount: payout, dueDate }],
    };
  }

  // The installments the fiche and the payment deadlines call late (installmentsModel.listLate, the
  // collection alert's own read: due + LATE_AFTER_DAYS passed, or the guest has arrived; a plan covered
  // by what it collected owes nothing), per stay. A schema without the table has none.
  function lateInstallmentsOf(today) {
    const byStay = new Map();
    let rows = [];
    try {
      rows = require('../../payments/models/installmentsModel').buildModel(database)
        .listLate({ cutoff: addDaysToIsoDate(today, -installmentPlan.LATE_AFTER_DAYS), today });
    } catch { rows = []; }
    for (const row of rows) {
      const list = byStay.get(row.reservationId) || [];
      list.push(row);
      byStay.set(row.reservationId, list);
    }
    return byStay;
  }

  return {
    // Financial summary for a date range; each reservation carries its payment status.
    //
    // All amounts are driven by the **encaissement** schedule (depositAmount + balanceAmount +
    // complementAmount), NEVER `finalPrice`. Rationale: `finalPrice` excludes the tourist tax
    // and the 3rd-bucket complement, so summing it produces a `totalRevenue` that no longer matches what is
    // collected and the cards lose coherence. The encaissement amounts capture what the
    // customer actually owes (tax included where applicable) and add up by construction.
    //
    // `revenueByProperty` (added 2026-06-02) aggregates per logement so the FinancePage's
    // overview chart can render "revenu par logement" instead of "revenu par réservation"
    // (which was unreadable when many reservations stacked up).
    // specs/accounting/finance-per-property-revenue-chart.md — `revenueByProperty` (period) and
    // `yearToDateByProperty` (Jan 1 → today) are the two windows of that chart's tabs: both carry a
    // `revenueHt`, are seeded from the properties table (a logement with no reservation appears at
    // 0), and are sorted revenue desc with ties broken by name.
    // specs/accounting/finance-overview-rework.md §3.2 — every revenue figure is Σ « total de séjour », a reservation
    // counted by its DEPARTURE date (endDate). The period uses the du/au range; two extra figures cover
    // the calendar year (to-date + full). « Encaissé » = the accounting total (comptaCollected).
    // specs/pricing/booking-pace.md §3.1 — every stay that is or was on the books, with its « total de séjour »:
    // live reservations, manually cancelled ones (kept with `cancelledAt`), and those an approved iCal
    // cancellation deleted (`booking_pace_cancellations`). A cancelled stay is valued as it stood on the
    // books, before any refund of its cancellation.
    // `withTax` (specs/accounting/finance-dashboard-redesign.md rule 53) adds `taxInTotal` (withTouristTaxInTotal) to
    // the stays read from the reservations, so the dashboard's revenue of the nights leaves the tourist tax
    // out; the pace reads the stays without it, unchanged.
    getPaceStays({ propertyId, withTax = false } = {}) {
      const scope = scopeSql({ propertyId });
      const hasCancelledAt = hasReservationColumn('cancelledAt');
      const rows = database.prepare(`
        SELECT r.*, ${REFUND_COLS}
        FROM read_reservations r
        WHERE r.kind ${hasCancelledAt ? "IN ('reservation', 'cancelled')" : "= 'reservation'"}${scope.sql}
      `).all(...scope.params);
      const taxed = withTax ? new Map(ctx.model.withTouristTaxInTotal(rows).map((r) => [r.id, r.taxInTotal])) : null;
      // The engine's price of each night, one grouped read (specs/accounting/finance-revenue-by-stay-night.md rule 2).
      const weights = new Map();
      if (database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reservation_nights'").get()) {
        database.prepare(`
          SELECT rn.reservationId AS id, rn.date AS date, rn.price AS price
          FROM read_reservation_nights rn JOIN read_reservations r ON r.id = rn.reservationId
          WHERE r.kind ${hasCancelledAt ? "IN ('reservation', 'cancelled')" : "= 'reservation'"}${scope.sql}
          ORDER BY rn.reservationId, rn.date
        `).all(...scope.params).forEach((n) => {
          if (!weights.has(n.id)) weights.set(n.id, []);
          weights.get(n.id).push({ date: n.date, price: n.price });
        });
      }
      const stays = rows.map((r) => {
        const cancelledOn = hasCancelledAt && r.kind === 'cancelled' ? bookingDayOf(r.cancelledAt) : null;
        return {
          propertyId: r.propertyId,
          startDate: r.startDate,
          endDate: r.endDate,
          totalSejour: totalSejour(cancelledOn ? { ...r, refundsBookTtc: 0 } : r),
          bookedOn: bookingDayOf(r.createdAt),
          cancelledOn,
          nightWeights: weights.get(r.id) || null,
          ...(taxed ? { taxInTotal: taxed.get(r.id) } : {}),
        };
      });
      const hasLedger = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'booking_pace_cancellations'").get();
      if (hasLedger) {
        require('../ports/calendar').listPaceCancellations(database, propertyId)
          .forEach((l) => stays.push({
            propertyId: l.propertyId,
            startDate: l.startDate,
            endDate: l.endDate,
            totalSejour: Number(l.totalSejour || 0),
            bookedOn: bookingDayOf(l.reservationCreatedAt),
            cancelledOn: bookingDayOf(l.cancelledAt),
          }));
      }
      return stays;
    },

    /**
     * The booking pace's tracking start (`paceStartOf` of `getPaceStays`) from the creation days alone: the same
     * stays (cancelled ones and the cancellation ledger included), without pricing a single one.
     */
    getPaceStart({ propertyId } = {}) {
      const scope = scopeSql({ propertyId });
      const hasCancelledAt = hasReservationColumn('cancelledAt');
      const days = database.prepare(`
        SELECT r.createdAt AS createdAt FROM read_reservations r
        WHERE r.kind ${hasCancelledAt ? "IN ('reservation', 'cancelled')" : "= 'reservation'"}${scope.sql}
      `).all(...scope.params).map((r) => ({ bookedOn: bookingDayOf(r.createdAt) }));
      const hasLedger = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'booking_pace_cancellations'").get();
      if (hasLedger) {
        require('../ports/calendar').listPaceCancellationDays(database, propertyId)
          .forEach((l) => days.push({ bookedOn: bookingDayOf(l.createdAt) }));
      }
      return paceStartOf(days);
    },

    // Projection by a target date (specs/accounting/finance-overview-rework.md §3.4): the revenue realised by that
    // date = Σ total-de-séjour of reservations attributed on/before it, split into the accounting
    // « encaissé » and the rest still « en attente ». Attribution = solde payment date, else departure
    // (specs/accounting/fiscal-year-and-nights-sold.md §3.2 rule 8).
    getProjection({ date, propertyId } = {}) {
      const targetDate = date || todayIso();
      const scope = scopeSql({ propertyId });

      const reservations = database.prepare(`
        SELECT r.*, c.lastName, c.firstName, c.email, p.name as propertyName,
               ${ATTRIBUTION_DATE_SQL} AS attributionDate,
               ${REFUND_COLS}
        FROM read_reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation' AND ${ATTRIBUTION_DATE_SQL} <= ?${scope.sql}
        ORDER BY ${ATTRIBUTION_DATE_SQL}
      `).all(targetDate, ...scope.params);

      let total = 0;
      let collected = 0;
      const details = [];

      for (const r of reservations) {
        const stay = totalSejour(r);
        const comp = comptaCollected(r);
        total += stay;
        collected += comp;
        details.push({
          reservationId: r.id,
          clientName: `${r.firstName} ${r.lastName}`,
          propertyName: r.propertyName,
          startDate: r.startDate,
          endDate: r.endDate,
          totalSejour: stay,
          collected: comp,
          settled: isSettled(r),
        });
      }

      return {
        targetDate,
        total: round2(total),                       // Σ total-séjour by the target date
        collected: round2(collected),               // accounting total among them
        pending: round2(total - collected),         // the rest
        details,
      };
    },

    // The whole "Suivi opérationnel" section, fully shaped: overdue (sorted + aggregates),
    // pending list, and the flat upcoming list (top-N per property).
    getOperational({ propertyId } = {}) {
      const today = todayIso();
      const scope = scopeSql({ propertyId });

      const allRows = database.prepare(`
        SELECT r.*, c.lastName, c.firstName, c.email, c.phone, p.name as propertyName,
               ${REFUND_COLS}
        FROM read_reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation'${scope.sql}
        ORDER BY r.startDate
      `).all(...scope.params);

      const enrich = (r) => ({
        ...r,
        ...computePaymentStatus(r, today),
        totalSejour: totalSejour(r),
        // Real outstanding amount = Σ still-owed buckets (deposit + balance + both complements),
        // each counted only when not yet settled (specs/accounting/finance-operational-remaining-to-pay.md §3).
        remainingToPay: remainingToPay(r),
        settled: isSettled(r),
        nights: nightsBetween(r.startDate, r.endDate),
        ...settleAllOf(r, today),
      });

      // Overdue (specs/accounting/finance-dashboard-redesign.md rule 34): an own-channel stay whose acompte or solde
      // is past due — `isDirectChannel`, never `platform === 'direct'`, so a « Compté comme vente
      // directe » platform is chased like a direct booking — and a platform stay whose payout is late
      // (departure + the platform's payout delay, specs/platforms/platform-payout-due-date.md). Platforms collect
      // the guest's payment themselves: only their own transfer can be late.
      const lateInstallmentsByStay = lateInstallmentsOf(today);
      const overdueReservations = allRows.map(enrich)
        .map((r) => overdueOf(r, today, lateInstallmentsByStay.get(r.id)))
        .filter(Boolean)
        .sort((a, b) => (a.oldestDueDate || '').localeCompare(b.oldestDueDate || ''));
      const overdueTotalAmount = round2(
        overdueReservations.reduce((sum, r) => sum + Number(r.overdueAmount || 0), 0),
      );
      const payoutRows = overdueReservations.filter((r) => r.payoutOverdue);

      // Pending = PAST stays (endDate < today) not yet settled. The amount shown is the total de séjour;
      // a caisse-interne complement counts as settled so it drops out (§3.3 / §3.6).
      const pending = allRows.map(enrich)
        .filter((r) => r.endDate < today && !r.settled)
        .sort((a, b) => (a.endDate || '').localeCompare(b.endDate || ''));

      // Upcoming = endDate >= today, top-N per property by start date, flattened + sorted.
      const byProperty = new Map();
      for (const r of allRows) {
        if (r.endDate < today) continue;
        const list = byProperty.get(r.propertyId) || [];
        if (list.length < UPCOMING_PER_PROPERTY) {
          list.push(enrich(r));
          byProperty.set(r.propertyId, list);
        }
      }
      const upcoming = Array.from(byProperty.values())
        .flat()
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));

      // Column totals for each table footer (specs/accounting/finance-overview-rework.md §3.6). Sums match the
      // displayed columns: a disabled deposit shows « Désactivé » (no amount) so it doesn't count.
      const sumBy = (rows, key, predicate) => round2(
        rows.reduce((s, r) => s + ((!predicate || predicate(r)) ? Number(r[key] || 0) : 0), 0),
      );
      const notDisabledDeposit = (r) => !r.depositDisabled;

      return {
        overdue: {
          reservations: overdueReservations,
          count: overdueReservations.length,
          totalAmount: overdueTotalAmount,
          totals: { overdueAmount: overdueTotalAmount },
          payouts: {
            count: payoutRows.length,
            totalAmount: round2(payoutRows.reduce((sum, r) => sum + Number(r.overdueAmount || 0), 0)),
          },
        },
        pending: {
          reservations: pending,
          totals: {
            depositAmount: sumBy(pending, 'depositAmount', notDisabledDeposit),
            balanceAmount: sumBy(pending, 'balanceAmount'),
            complementAmount: sumBy(pending, 'complementAmount'),
            endOfStayComplementAmount: sumBy(pending, 'endOfStayComplementAmount'),
            // Real outstanding (§3 rule 4) — Σ remainingToPay; replaces the deposit+balance-only remainingDue.
            remainingToPay: sumBy(pending, 'remainingToPay'),
            remainingDue: sumBy(pending, 'remainingDue'),
            totalSejour: sumBy(pending, 'totalSejour'),
          },
        },
        upcoming: {
          reservations: upcoming,
          totals: {
            depositAmount: sumBy(upcoming, 'depositAmount', notDisabledDeposit),
            balanceAmount: sumBy(upcoming, 'balanceAmount'),
            complementAmount: sumBy(upcoming, 'complementAmount'),
            endOfStayComplementAmount: sumBy(upcoming, 'endOfStayComplementAmount'),
            // Σ still-owed buckets — drives the « En attente de paiement » chip of the upcoming
            // payments table (specs/accounting/finance-operational-remaining-to-pay.md §3 rule 3).
            remainingToPay: sumBy(upcoming, 'remainingToPay'),
            totalSejour: sumBy(upcoming, 'totalSejour'),
          },
        },
      };
    },

  };
}

module.exports = { buildFinanceOutlook };
