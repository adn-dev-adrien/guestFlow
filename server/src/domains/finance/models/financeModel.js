// Finance model — all finance DB access + shaping. Returns ready-to-render payloads so the client
// renders only. Payment figures come from the shared computePaymentStatus authority.
const { taxOnArrivalSql, weRemitSql } = require('../../pricing/utils/touristTaxFreeze');
const { refundsTotalSql, refundLinesTotalSql } = require('../../pricing/utils/pricing/refunds/register');
const db = require('../../../database');
const { computePaymentStatus, round2 } = require('../../pricing/utils/paymentStatus');
const { htOfPortion } = require('../../pricing/utils/pricing/vat');
const financeSaleLines = require('../utils/financeSaleLines');
const { isSettled, comptaCollected } = require('../../pricing/utils/reservationSettlement');
const fiscalYearUtil = require('../utils/fiscalYear');
const { bookingChannelOf } = require('../../../shared/attributionChannel');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { exerciseMonths } = require('../utils/exerciseOverview');
const { internalCashOf } = require('../utils/internalCash');
const vatRegimeModel = require('./vatRegimeModel');
const { touristTaxInTotal } = require('../../pricing/utils/stayTouristTaxInTotal');
const { PROPERTY_ORDER_SQL } = require('../../catalogue/utils/propertyOrder');
const { todayIso, nightsBetween, totalSejour, getFiscalYearEndMonth, TAX_FACTS_CHUNK } = require('./financeReadHelpers');
const { buildFinanceTouristTax } = require('./financeTouristTaxModel');
const { buildFinanceOutlook } = require('./financeOutlookModel');

// The column of the platform penalties (specs/accounting/reconciliation-assisted-matching.md rule 27). Named in an
// explicit column list, so a hand-built reservations table of a unit suite without it still reads 0.
const penaltyColumn = (database) => (database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'platformPenaltyAmount')
  ? 'r.platformPenaltyAmount' : '0 AS platformPenaltyAmount');

// specs/accounting/fiscal-year-and-nights-sold.md §3.2 — SQL twin of reservationSettlement's `attributionDate`:
// the date a stay is attached to for accounting = when its SOLDE was collected, falling back to the
// departure date when it never was (unpaid stay, or no solde at all). Every money window of this file
// filters and sorts on it instead of `r.endDate`, because the books are kept on a cash basis.
// `DATE(...)` normalises a legacy 'YYYY-MM-DD HH:MM:SS' value to a plain day.
// Pinned against the JS helper by tests/finance-attribution-date.unit.test.js.
//
// Guarded at factory level like the refund columns below: a minimal test schema without
// `balancePaidDate` degrades to the plain departure date rather than failing every query.
const attributionDateSql = ({ withPlan }) => `(
  CASE${withPlan ? `
    WHEN TRIM(COALESCE(r.installmentsLastPaidDate, '')) <> '' THEN DATE(r.installmentsLastPaidDate)` : ''}
    WHEN r.balancePaid = 1 AND TRIM(COALESCE(r.balancePaidDate, '')) <> ''
      THEN DATE(r.balancePaidDate)
    ELSE r.endDate
  END
)`;

// specs/accounting/finance-overview-rework.md §3.7 — element-by-element HT (decision 2026-06-16): the VAT-able revenue
// of a reservation is `finalPrice` (accommodation + options + resources, single global rate); the tourist
// tax bears NO VAT and is NOT revenue HT. The HT fraction of the full TTC is therefore
// (finalPrice ÷ (1+vat)) ÷ (finalPrice + touristTax). We apply that fraction to whatever TTC portion we're
// summing (total de séjour, encaissé, …) so the HT stays consistent with the TTC figure shown above it.
function htAmount(r, ttcPortion, vatRate) {
  return htOfPortion({
    portion: ttcPortion, finalPrice: r.finalPrice, touristTaxTotal: r.touristTaxTotal, vatRate,
  });
}

function createFinanceModel(database) {
  const TAX_ON_ARRIVAL = taxOnArrivalSql(database);
  const hasReservationColumn = (name) => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === name); }
    catch { return false; }
  };
  // The window key of every money query (see attributionDateSql above).
  // A plan fully collected attaches the stay to the day its last installment was (rule 37).
  const ATTRIBUTION_DATE_SQL = hasReservationColumn('balancePaidDate')
    ? attributionDateSql({ withPlan: hasReservationColumn('installmentsLastPaidDate') })
    : 'r.endDate';

  // specs/sas/collect-stay-payment-at-check-in.md §3.4 — the caisse-interne flags of the stay buckets.
  // Guarded like every other late column: a minimal test schema without them reads 0 = « nothing was
  // collected in cash », i.e. the pre-spec behaviour.
  const STAY_CASH_COLS = [
    hasReservationColumn('depositPaidCash') ? 'depositPaidCash' : '0 AS depositPaidCash',
    hasReservationColumn('balancePaidCash') ? 'balancePaidCash' : '0 AS balancePaidCash',
  ].join(', ');

  // specs/sas/arrival-payment-detail-and-adjustment.md rule 21 — the réduction / pourboire of the single
  // arrival payment, and the group that says whether it is on the books at all. Guarded like every
  // other late column: without them a row reads « rien d'ajusté », i.e. the pre-spec behaviour.
  const ARRIVAL_ADJUSTMENT_COLS = [
    hasReservationColumn('arrivalPaymentGroup') ? 'r.arrivalPaymentGroup' : 'NULL AS arrivalPaymentGroup',
    hasReservationColumn('arrivalPaymentReduction') ? 'r.arrivalPaymentReduction' : 'NULL AS arrivalPaymentReduction',
    hasReservationColumn('arrivalPaymentTip') ? 'r.arrivalPaymentTip' : 'NULL AS arrivalPaymentTip',
  ].join(', ');
  // specs/payments/mixed-method-payments.md rule 27 — the split payments' aggregates, read by the settlement rules.
  const SPLIT_COLS = ['splitOffBooksAmount', 'splitWaivedAmount', 'splitWaivedCashAmount', 'splitShortfallDue']
    .map((c) => (hasReservationColumn(c) ? `r.${c}` : `0 AS ${c}`))
    .concat(hasReservationColumn('splitSoldeBooksShare') ? 'r.splitSoldeBooksShare' : 'NULL AS splitSoldeBooksShare').join(', ');

  // specs/payments/reservation-refunds.md §3.3 — per-reservation refund totals, injected into every query that
  // feeds totalSejour/comptaCollected. Guarded like the mid-stay columns: a minimal test schema without
  // the refund tables degrades to 0 (no refund) instead of failing the query.
  const hasRefundTables = (() => {
    try {
      return database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'reservation_refunds'").get() != null;
    } catch { return false; }
  })();
  const REFUND_COLS = hasRefundTables
    ? `${refundsTotalSql('turnover', 'book')} AS refundsBookTtc,
       ${refundsTotalSql('turnover', 'withCash')} AS refundsWithCashTtc`
    : '0 AS refundsBookTtc, 0 AS refundsWithCashTtc';
  // specs/accounting/finance-dashboard-redesign.md §4.1 — optional scoping of the money queries: one logement
  // (rule 3), and the books « as they stood » at a past date for the year-over-year reading (rule 21).
  const scopeSql = ({ propertyId, knownAt } = {}, alias = 'r') => {
    const clauses = [];
    const params = [];
    if (propertyId != null && propertyId !== '') { clauses.push(`${alias}.propertyId = ?`); params.push(Number(propertyId)); }
    if (knownAt) { clauses.push(`DATE(${alias}.createdAt) <= ?`); params.push(knownAt); }
    return { sql: clauses.map((c) => ` AND ${c}`).join(''), params };
  };

  // pricing-components rules 31, 67 (owner 2026-11-15) — a stay the sale-line readers serve shows the HT its sale lines give
  // (utils/financeSaleLines.js); every other stay keeps `htAmount`. The earnings stay `totalSejour` for every stay. One reader per page read.
  let saleReader = null;
  const htOf = (r, portion, rate) => {
    const fromLines = saleReader ? saleReader.ht(r, portion) : null;
    return fromLines == null ? htAmount(r, portion, rate) : fromLines;
  };
  const withSaleReader = (fn) => function readingSaleLines(...args) {
    const previous = saleReader;
    saleReader = previous || financeSaleLines.create(database);
    try { return fn.apply(this, args); } finally { saleReader = previous; }
  };

  const ctx = { database, TAX_ON_ARRIVAL, hasRefundTables, hasReservationColumn, ATTRIBUTION_DATE_SQL, REFUND_COLS, scopeSql };
  const model = {
    ...buildFinanceTouristTax(ctx),
    ...buildFinanceOutlook(ctx),
    // specs/accounting/stay-profile.md rule 22 and specs/accounting/finance-dashboard-redesign.md rule 53 — the ONE reading of
    // the tourist tax inside each stay's « total de séjour » (utils/stayTouristTaxInTotal.js): where it
    // sits (collected at arrival — TAX_ON_ARRIVAL_SQL, the tax page's own predicate — or through a plan)
    // and the tax its book refunds gave back, read in one query. Returns the rows with `taxInTotal`. The
    // stay profile's basket and the dashboard's revenue of the nights both leave the tax out through it.
    withTouristTaxInTotal(reservations) {
      const ids = reservations.map((r) => r.id).filter((id) => id != null);
      const facts = new Map();
      if (ids.length) {
        const tableExists = (name) => database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) != null;
        const onArrival = tableExists('platforms') && tableExists('ical_sources') && hasReservationColumn('touristTaxInComplement')
          ? TAX_ON_ARRIVAL
          : (hasReservationColumn('touristTaxInComplement') ? '(r.touristTaxInComplement = 1)' : '(0)');
        const plan = tableExists('reservation_installments')
          ? '(EXISTS (SELECT 1 FROM read_reservation_installments i WHERE i.reservationId = r.id))'
          : '(0)';
        const refunded = tableExists('reservation_refund_lines') && tableExists('reservation_refunds')
          ? refundLinesTotalSql('journal', 'book', "rl.lineKey = 'touristTax'")
          : '0';
        // In chunks: SQLite caps the bound parameters of one statement (32 766), a large book must not 500.
        for (let i = 0; i < ids.length; i += TAX_FACTS_CHUNK) {
          const chunk = ids.slice(i, i + TAX_FACTS_CHUNK);
          database.prepare(`SELECT r.id, ${onArrival} AS taxOnArrival, ${plan} AS hasPlan, ${refunded} AS refundedTax
            FROM read_reservations r WHERE r.id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)
            .forEach((f) => facts.set(f.id, { taxOnArrival: Boolean(f.taxOnArrival), hasPlan: Boolean(f.hasPlan), refundedTax: Number(f.refundedTax || 0) }));
        }
      }
      return reservations.map((r) => ({ ...r, taxInTotal: touristTaxInTotal(r, facts.get(r.id)) }));
    },

    getSummary({ from, to, fiscalYear, propertyId, knownAt } = {}) {
      const scope = scopeSql({ propertyId, knownAt });
      const devisScope = scopeSql({ propertyId, knownAt }, 'read_reservations');
      const operationalScope = scopeSql({ propertyId }, 'read_reservations');
      const today = todayIso();
      const start = from || today;
      const end = to || '2099-12-31';

      // Selected exercise + the selector's options (specs/accounting/fiscal-year-and-nights-sold.md §3.5).
      const endMonth = getFiscalYearEndMonth(database);
      const exercise = fiscalYearUtil.resolve(endMonth, { key: fiscalYear, today });
      const currentExercise = fiscalYearUtil.containing(endMonth, today);
      const attributionRange = database.prepare(`
        SELECT MIN(${ATTRIBUTION_DATE_SQL}) AS minDate, MAX(${ATTRIBUTION_DATE_SQL}) AS maxDate
        FROM read_reservations r WHERE r.kind = 'reservation'
      `).get() || {};
      const fiscalYears = fiscalYearUtil.list(endMonth, {
        minDate: attributionRange.minDate,
        maxDate: attributionRange.maxDate,
        today,
      });

      const reservations = database.prepare(`
        SELECT r.*, c.lastName, c.firstName, c.email, p.name as propertyName,
               ${ATTRIBUTION_DATE_SQL} AS attributionDate,
               ${REFUND_COLS}
        FROM read_reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation'
          AND ${ATTRIBUTION_DATE_SQL} >= ? AND ${ATTRIBUTION_DATE_SQL} <= ?${scope.sql}
        ORDER BY ${ATTRIBUTION_DATE_SQL}
      `).all(start, end, ...scope.params);

      // Rule 12d — the HT figures only mean something while a stay of the view is under VAT, or the
      // regime in force is: a view of « Sans TVA » stays alone drops them.
      const inForceVat = vatRegimeModel.inForceBlock(database);
      let showHt = !inForceVat || inForceVat.regime === 'subject';
      const vatPeriods = vatRegimeModel.listPeriods(database);
      const vatOf = (r) => {
        const regime = vatRegimeModel.forRow(database, r, vatPeriods);
        if (regime.regime === 'subject') showHt = true;
        return regime.rate;
      };
      let revenueTotal = 0;
      let totalCollected = 0;
      let revenueTotalHt = 0;
      let totalCollectedHt = 0;
      // specs/accounting/finance-ht-collection-and-last-year-line.md rule 8 — per stay, so an overpaid or refunded stay never moves another's remainder.
      let htCollectedCapped = 0;
      // specs/accounting/finance-internal-cash-and-plugin-activity.md rule 3 — the caisse interne rides on the same loops, attributed like the revenue.
      let internalCashTotal = 0;
      // The three per-logement aggregates are seeded from the properties table so every logement is in
      // the payload, 0 included (specs/accounting/finance-per-property-revenue-chart.md rule 6). Each one now also
      // carries the NIGHTS SOLD over its window (specs/accounting/fiscal-year-and-nights-sold.md §3.3).
      const emptyAgg = (p) => ({ propertyId: p.id, propertyName: p.name, revenue: 0, revenueHt: 0, nights: 0 });
      const allProperties = propertyId != null && propertyId !== ''
        ? database.prepare('SELECT id, name FROM read_properties WHERE id = ?').all(Number(propertyId))
        : database.prepare(`SELECT id, name FROM read_properties ${PROPERTY_ORDER_SQL}`).all();
      const byProperty = new Map(allProperties.map((p) => [p.id, emptyAgg(p)]));
      const yearByProperty = new Map(allProperties.map((p) => [p.id, emptyAgg(p)]));
      const yearTotalByProperty = new Map(allProperties.map((p) => [p.id, emptyAgg(p)]));
      const finalizeByProperty = (map) => Array.from(map.values())
        .map((p) => ({
          propertyId: p.propertyId,
          propertyName: p.propertyName,
          revenue: round2(p.revenue),
          revenueHt: round2(p.revenueHt),
          nights: p.nights,
        }))
        .sort((a, b) => (b.revenue - a.revenue) || a.propertyName.localeCompare(b.propertyName, 'fr'));
      // A reservation absent from the seed (its logement was deleted) still contributes, under its own
      // name, rather than vanishing from the aggregate.
      const accumulate = (map, r, stay, stayHt, nights) => {
        const agg = map.get(r.propertyId)
          || { propertyId: r.propertyId, propertyName: r.propertyName, revenue: 0, revenueHt: 0, nights: 0 };
        agg.revenue += stay;
        agg.revenueHt += stayHt;
        agg.nights += nights;
        map.set(r.propertyId, agg);
      };

      // « Canaux de réservation » (specs/site/site-traffic-analytics.md rules 21-23): fed by the SAME loops
      // and the same per-row figures as the per-logement aggregates, so both totals match by
      // construction (rule 22).
      const byChannel = new Map();
      const yearByChannel = new Map();
      const accumulateChannel = (map, r, stay, stayHt, nights) => {
        const ch = bookingChannelOf(r, isDirectChannel);
        const agg = map.get(ch.key) || { ...ch, reservations: 0, nights: 0, revenue: 0, revenueHt: 0 };
        agg.reservations += 1;
        agg.nights += nights;
        agg.revenue += stay;
        agg.revenueHt += stayHt;
        map.set(ch.key, agg);
      };
      // Website requests of a window, per source: how many were asked, how many became bookings.
      const requestStats = database.prepare(`
        SELECT attributionChannel, COUNT(*) AS requests,
               SUM(CASE WHEN devisStatus = 'converted' THEN 1 ELSE 0 END) AS converted
        FROM read_reservations
        WHERE kind = 'devis' AND requestOrigin = 'public'
          AND date(createdAt) >= ? AND date(createdAt) <= ?${devisScope.sql}
        GROUP BY attributionChannel
      `);
      const finalizeByChannel = (map, from, to) => {
        for (const row of requestStats.all(from, to, ...devisScope.params)) {
          const ch = bookingChannelOf({ requestOrigin: 'public', attributionChannel: row.attributionChannel }, isDirectChannel);
          const agg = map.get(ch.key) || { ...ch, reservations: 0, nights: 0, revenue: 0, revenueHt: 0 };
          agg.requests = (agg.requests || 0) + row.requests;
          agg.converted = (agg.converted || 0) + row.converted;
          map.set(ch.key, agg);
        }
        return Array.from(map.values())
          .map(({ key, group, channel, label, reservations: count, nights, revenue, revenueHt, requests, converted }) => ({
            key, group, channel, label, reservations: count, nights,
            revenue: round2(revenue), revenueHt: round2(revenueHt),
            ...(group === 'site' ? {
              requests: requests || 0,
              converted: converted || 0,
              conversionRate: requests ? Math.round(((converted || 0) / requests) * 1000) / 10 : null,
            } : {}),
          }))
          .sort((a, b) => (b.revenue - a.revenue) || a.label.localeCompare(b.label, 'fr'));
      };
      // The card's three blocks, all figures computed here (rule 23): the website rows and their
      // subtotal, the platforms + manual direct, and the grand total — equal to the per-logement one.
      const channelBreakdown = (rows) => {
        const add = (list) => list.reduce((acc, r) => ({
          reservations: acc.reservations + r.reservations,
          nights: acc.nights + r.nights,
          revenue: round2(acc.revenue + r.revenue),
          revenueHt: round2(acc.revenueHt + r.revenueHt),
        }), { reservations: 0, nights: 0, revenue: 0, revenueHt: 0 });
        const siteRows = rows.filter((r) => r.group === 'site');
        const requests = siteRows.reduce((n, r) => n + r.requests, 0);
        const converted = siteRows.reduce((n, r) => n + r.converted, 0);
        return {
          site: {
            rows: siteRows,
            subtotal: { ...add(siteRows), requests, converted, conversionRate: requests ? Math.round((converted / requests) * 1000) / 10 : null },
          },
          others: rows.filter((r) => r.group !== 'site'),
          total: add(rows),
        };
      };

      let revenueTotalNights = 0;
      const enriched = reservations.map((r) => {
        const stay = totalSejour(r);
        const rate = vatOf(r);
        const stayHt = htOf(r, stay, rate);
        const settled = isSettled(r);
        const collected = comptaCollected(r);
        const nights = nightsBetween(r.startDate, r.endDate);
        revenueTotal += stay;
        revenueTotalHt += stayHt;
        revenueTotalNights += nights;
        totalCollected += collected;
        const collectedHt = htOf(r, collected, rate);
        totalCollectedHt += collectedHt;
        const remainingHt = Math.max(0, stayHt - Math.max(0, collectedHt));
        htCollectedCapped += stayHt - remainingHt;
        const internalCash = internalCashOf(r);
        internalCashTotal += internalCash;

        accumulate(byProperty, r, stay, stayHt, nights);
        accumulateChannel(byChannel, r, stay, stayHt, nights);

        const status = computePaymentStatus(r, today);
        return {
          ...r,
          totalSejour: stay,
          internalCash,
          nights,
          settled,
          remainingDue: status.remainingDue,
          paymentComplete: status.paymentComplete,
        };
      });

      const revenueByProperty = finalizeByProperty(byProperty);

      // Exercise cards — the SELECTED fiscal year, independent of the du/au period. Attributed by the
      // accounting date, so a stay settled before the closing counts in the closing exercise even when
      // the guest leaves after it (specs/accounting/fiscal-year-and-nights-sold.md §3.2).
      const yearRows = database.prepare(`
        SELECT r.id,
               depositAmount, balanceAmount, complementAmount, complementPaidCash,
               depositPaid, balancePaid, complementPaid, endOfStayComplementPaid,
               ${STAY_CASH_COLS},
               endOfStayComplementAmount, endOfStayComplementPaidCash, midStaySettledNotes,
               r.startDate, r.endDate,
               ${ATTRIBUTION_DATE_SQL} AS attributionDate,
               finalPrice, touristTaxTotal, platformCommissionAmount, acompteCommissionAmount, ${penaltyColumn(database)},
               r.propertyId, p.name AS propertyName,
               r.platform, r.requestOrigin, r.attributionChannel,
               ${ARRIVAL_ADJUSTMENT_COLS},
               ${SPLIT_COLS},
               ${REFUND_COLS}
        FROM read_reservations r JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation'
          AND ${ATTRIBUTION_DATE_SQL} >= ? AND ${ATTRIBUTION_DATE_SQL} <= ?${scope.sql}
      `).all(exercise.from, exercise.to, ...scope.params);
      let yearToDate = 0;
      let yearTotal = 0;
      let yearToDateHt = 0;
      let yearTotalHt = 0;
      let yearToDateNights = 0;
      let yearTotalNights = 0;
      // specs/accounting/finance-dashboard-redesign.md rule 22 (from finance-exercise-overview-charts.md rule 3) —
      // the exercise's months ride on this very loop, so they add up to `yearTotal` by construction.
      const byMonth = new Map(exerciseMonths(exercise.from, exercise.to).map((m) => [m.month, { ...m, revenue: 0, revenueHt: 0, past: 0, upcoming: 0, nights: 0, internalCash: 0 }]));
      for (const r of yearRows) {
        const stay = totalSejour(r);
        const stayHt = htOf(r, stay, vatOf(r));
        const nights = nightsBetween(r.startDate, r.endDate);
        yearTotal += stay;
        yearTotalHt += stayHt;
        yearTotalNights += nights;
        accumulate(yearTotalByProperty, r, stay, stayHt, nights);
        const month = byMonth.get(String(r.attributionDate).slice(0, 7));
        if (month) {
          month.revenue += stay;
          month.revenueHt += stayHt;
          month.nights += nights;
          month.internalCash += internalCashOf(r);
          // Rule 9 — « à venir » = attributed after today (solde not yet collected, stay not yet over).
          if (r.attributionDate <= today) month.past += stay; else month.upcoming += stay;
        }
        // « Depuis le début de l'exercice » stops at today — on a closed exercise that is the whole
        // exercise (rule 16), on a future one it is empty (rule 17).
        if (r.attributionDate <= today) {
          yearToDate += stay;
          yearToDateHt += stayHt;
          yearToDateNights += nights;
          accumulate(yearByProperty, r, stay, stayHt, nights);
          accumulateChannel(yearByChannel, r, stay, stayHt, nights);
        }
      }
      const yearToDateByProperty = finalizeByProperty(yearByProperty);
      const yearTotalByPropertyList = finalizeByProperty(yearTotalByProperty);
      const revenueByChannel = channelBreakdown(finalizeByChannel(byChannel, start, end));
      const yearToDateByChannel = channelBreakdown(finalizeByChannel(yearByChannel, exercise.from, today < exercise.to ? today : exercise.to));
      const monthsOfExercise = Array.from(byMonth.values()).map((m) => ({
        ...m,
        revenue: round2(m.revenue),
        revenueHt: round2(m.revenueHt),
        past: round2(m.past),
        upcoming: round2(m.upcoming),
        internalCash: round2(m.internalCash),
      }));

      return {
        revenueTotal:   round2(revenueTotal),   // Σ total-séjour over the period (by attribution date)
        revenueTotalHt: round2(revenueTotalHt), // …its element-by-element HT (tax excluded, ÷ vat)
        showHt,                                 // false when no stay of the view is under VAT (HT = TTC)
        revenueTotalNights,                     // …and the nights sold over that same set
        totalCollected: round2(totalCollected), // accounting total (encaissé)
        totalCollectedHt: round2(totalCollectedHt),
        htCollection: {
          total: round2(revenueTotalHt),
          collected: round2(htCollectedCapped),
          remaining: round2(round2(revenueTotalHt) - round2(htCollectedCapped)),
        },
        internalCashTotal: round2(internalCashTotal), // caisse interne of the period's stays, display only (never in the revenue)
        yearToDate:     round2(yearToDate),      // Σ total-séjour, exercise start → today
        yearToDateHt:   round2(yearToDateHt),
        yearToDateNights,
        yearTotal:      round2(yearTotal),       // Σ total-séjour, whole selected exercise
        yearTotalHt:    round2(yearTotalHt),
        yearTotalNights,
        reservations:   enriched,
        revenueByProperty,      // period, per logement (+ revenueHt + nights, zero-seeded)
        yearToDateByProperty,   // exercise start → today, per logement (same shape)
        yearTotalByProperty: yearTotalByPropertyList, // whole exercise, per logement (same shape)
        revenueByChannel,       // period, per booking channel (platforms, website by source, direct)
        yearToDateByChannel,    // exercise start → today, per booking channel (same shape)
        exerciseMonths: monthsOfExercise, // every month of the exercise: revenue split past / upcoming
        // The exercise the annual figures describe + the selector's options (§3.5).
        fiscalYear: { ...exercise, isCurrent: Boolean(currentExercise && currentExercise.key === exercise.key) },
        fiscalYears,
      };
    },

    // specs/accounting/vat-optional-mode.md rule 37 — every stay that ever took a payment, whatever the window: a
    // cancelled one keeps its acompte and its refund on their own dates. Same row shape as getSummary's
    // reservations, so the payments ledger reads it as is.
    getLedgerStays() {
      return database.prepare(`
        SELECT r.*, c.lastName, c.firstName, p.name AS propertyName,
               ${ATTRIBUTION_DATE_SQL} AS attributionDate,
               ${REFUND_COLS}
        FROM read_reservations r
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE r.kind IN ('reservation', 'cancelled')
      `).all();
    },

    // specs/accounting/finance-dashboard-redesign.md rules 26 + 28 — what the goal fields of Settings need: the
    // current and the next exercise (labels computed here, never on the client) and the current
    // exercise's revenue, the same figure the Suivi financier's hero shows for that exercise.
    getGoalContext() {
      const endMonth = getFiscalYearEndMonth(database);
      const today = todayIso();
      const current = fiscalYearUtil.containing(endMonth, today);
      const next = fiscalYearUtil.boundsForEndYear(endMonth, current.key + 1);
      const revenue = ctx.model.getSummary({ from: current.from, to: current.to, fiscalYear: current.key }).revenueTotal;
      return {
        current: { key: current.key, label: current.label, revenue },
        next: { key: next.key, label: next.label },
      };
    },

  };
  ctx.model = model;
  for (const [name, value] of Object.entries(model)) if (typeof value === 'function') model[name] = withSaleReader(value);

  return model;
}

const defaultModel = createFinanceModel(db);
defaultModel.buildModel = createFinanceModel;
// Shared with the dashboard model (specs/accounting/finance-dashboard-redesign.md §4.1), which composes this one
// and must never re-derive a stay's revenue or nights on its own.
defaultModel.helpers = { totalSejour, nightsBetween, getFiscalYearEndMonth, htAmount, todayIso, taxOnArrivalSql, weRemitSql };

module.exports = defaultModel;
