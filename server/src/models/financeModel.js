// Finance model — all finance DB access + shaping. Returns ready-to-render payloads so the client
// renders only. Payment figures come from the shared computePaymentStatus authority.

const { addDays } = require('../utils/dateDays');
const { todayIso: localTodayIso } = require('../utils/localDate');
const {
  isTouristTaxDeclarable, isTouristTaxFrozen, TAX_ON_ARRIVAL_SQL, WE_REMIT_SQL, taxOnArrivalSql, weRemitSql,
} = require('../utils/touristTaxFreeze');
const { isCheckoutDone } = require('../utils/endOfStayCheckout');
const {
  scopeSql: refundScopeSql, refundsTotalSql, refundLinesTotalSql,
} = require('../utils/pricing/refunds/register');
const db = require('../database');
const { quoteStoredReservation } = require('../utils/storedReservationQuote');
const { computePaymentStatus, round2 } = require('../utils/paymentStatus');
const { getMonthBounds } = require('../utils/financeCalcs');
const { htOfPortion, netFirst } = require('../utils/pricing/vat');
const financeSaleLines = require('../utils/financeSaleLines');
const { personNights, unitFromTotal } = require('../utils/pricing/touristTax');

// The column of the platform penalties (specs/accounting/reconciliation-assisted-matching.md rule 27). Named in an
// explicit column list, so a hand-built reservations table of a unit suite without it still reads 0.
const penaltyColumn = (database) => (database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'platformPenaltyAmount')
  ? 'r.platformPenaltyAmount' : '0 AS platformPenaltyAmount');
const {
  isSettled, remainingToPay, midStayNotesTotal, refundsBook, comptaCollected, arrivalPaymentAdjustment, platformPenalty, splitAdjustment, soldeCommissionOnBooks,
} = require('../utils/reservationSettlement');
const fiscalYearUtil = require('../utils/fiscalYear');
const { bookingChannelOf, platformDisplayName } = require('../utils/attributionChannel');
const { isDirectChannel } = require('../utils/platformNameFormat');
const { DEFAULT_PAYOUT_DUE_DAYS, normalizePayoutDueDays } = require('../utils/platformPayout');
const { addDaysToIsoDate } = require('../utils/devisHelpers');
const { exerciseMonths } = require('../utils/exerciseOverview');
const { internalCashOf } = require('../utils/internalCash');
const installmentPlan = require('../utils/installmentPlan');
const vatRegimeModel = require('./vatRegimeModel');
const { bookingDayOf } = require('../utils/vatRegime');
const { paceStartOf } = require('../utils/bookingPace');
const { touristTaxInTotal } = require('../utils/stayTouristTaxInTotal');
const { touristTaxSplitOf, markSplitDeclared } = require('../utils/staySeams');
const { splitChangeOf } = require('../utils/touristTaxReport');
const { touristTaxModeOf, modeRowOfSnapshot } = require('../utils/platformTaxMode');
const { freedReading, wholeNightsFreed, nightsOf } = require('../utils/touristTaxFall');
const { PROPERTY_ORDER_SQL } = require('../utils/propertyOrder');

/**
 * The payment flags « Tout solder » ticks on an operational row (specs/accounting/finance-dashboard-redesign.md rule 15): every bucket
 * still due, except what specs/payments/reservation-payment-ledger.md rule 68 (D20) keeps for the check-out — the end-of-stay
 * complement, and an arrival complement deferred to it (ticking that one settles both).
 */
function settleAllFieldsOf(r, today) {
  const due = (amount, paid) => Number(amount || 0) > 0 && !Number(paid || 0);
  const checkedOut = isCheckoutDone(r, { today });
  const endOfStayDue = due(r.endOfStayComplementAmount, r.endOfStayComplementPaid) && !Number(r.endOfStayComplementPaidCash || 0);
  const fields = [];
  if (!Number(r.depositDisabled || 0) && due(r.depositAmount, r.depositPaid)) fields.push('depositPaid');
  if (due(r.balanceAmount, r.balancePaid)) fields.push('balancePaid');
  if (due(r.complementAmount, r.complementPaid)
    && (checkedOut || !(Number(r.complementDeferredToCheckout || 0) === 1 && endOfStayDue))) fields.push('complementPaid');
  if (checkedOut && due(r.endOfStayComplementAmount, r.endOfStayComplementPaid)) fields.push('endOfStayComplementPaid');
  return fields;
}

/**
 * Why « Tout solder » has nothing to tick (reading of 2026-11-06, audit R26 finding 3): before the check-out, a row whose only
 * dues are the end-of-stay complement (and an arrival complement deferred to it) answers « Après le départ. »; null otherwise.
 */
function settleAllReasonOf(r, today, fields) {
  if (fields.length > 0 || isCheckoutDone(r, { today })) return null;
  const endOfStayDue = Number(r.endOfStayComplementAmount || 0) > 0
    && !Number(r.endOfStayComplementPaid || 0) && !Number(r.endOfStayComplementPaidCash || 0);
  return endOfStayDue ? 'Après le départ.' : null;
}

function settleAllOf(r, today) {
  const fields = settleAllFieldsOf(r, today);
  const reason = settleAllReasonOf(r, today, fields);
  return { settleAllFields: fields, ...(reason ? { settleAllReason: reason } : {}) };
}

const UPCOMING_PER_PROPERTY = 5;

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

function todayIso() {
  return localTodayIso();
}

function nightsBetween(startDate, endDate) {
  const ms = new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.round(ms / 86400000));
}

// specs/accounting/finance-overview-rework.md §3.1 + specs/platforms/fiche-total-sejour-net-of-commission.md — the « total de
// séjour » shown in the Suivi financier is the « total perçu sur le séjour » = what the operator actually
// earns = acompte + solde + complément d'arrivée + complément de fin de séjour, NET of the platform
// commission, with EVERY bucket EXCLUDED when settled via caisse interne (off-books). Direct →
// commission 0 → unchanged.
function totalSejour(r) {
  // specs/sas/collect-stay-payment-at-check-in.md §3.4 rule 18 — the acompte / solde joined the two
  // complements here: a stay collected in the caisse interne leaves the turnover too. « Hors
  // comptabilité » means out of what the operator declares earning, not merely out of the export,
  // and it is what keeps `comptaCollected + remainingToPay === totalSejour` true on such a stay.
  // A bucket that left the turnover takes ITS OWN commission with it, otherwise a cash-collected
  // OTA solde would leave a lone negative commission behind and break the invariant. A split solde takes only the share of
  // its commission the books carry (accounting-books-the-money-collected rule 18), exactly as `comptaCollected` does.
  const deposit = r.depositPaidCash ? 0 : Number(r.depositAmount || 0) - Number(r.acompteCommissionAmount || 0);
  const balance = r.balancePaidCash ? 0 : Number(r.balanceAmount || 0) - soldeCommissionOnBooks(r) - platformPenalty(r);
  const complement = r.complementPaidCash ? 0 : Number(r.complementAmount || 0);
  const endOfStay = r.endOfStayComplementPaidCash ? 0 : Number(r.endOfStayComplementAmount || 0);
  // specs/sas/arrival-payment-detail-and-adjustment.md rule 21 — a réduction accordée at the door lowers
  // what the operator earns exactly as a refund does, and a pourboire raises it. Applied here as well
  // as in `comptaCollected` so `comptaCollected + remainingToPay === totalSejour` keeps holding.
  // specs/payments/direct-installments.md rule 45 — an installment plan replaces the acompte and the solde (the
  // engine zeroes both): the plan's collected and still-due totals are the stay's pre-arrival money.
  const installments = round2(r.installmentsPaidAmount) + round2(r.installmentsUnpaidAmount);
  // specs/payments/mixed-method-payments.md rule 27 — a split payment's caisse-interne lines and geste commercial leave
  // the turnover; its reste à percevoir stays in it (still owed, counted by `remainingToPay`).
  const split = splitAdjustment(r);
  return round2(deposit + balance + complement + endOfStay + installments + midStayNotesTotal(r) - refundsBook(r)
    + arrivalPaymentAdjustment(r).net - split.offBooks - split.waived);
}

// `isSettled` (specs/accounting/finance-overview-rework.md §3.3), `remainingToPay`
// (specs/accounting/finance-operational-remaining-to-pay.md §3) and `comptaCollected` (« encaissé ») live in
// utils/reservationSettlement.js — the day-of-operations collection status and the refund dialog
// share the very same bucket rules (specs/planning/dashboard-collection-alert.md).

// Accounting closing month (specs/accounting/fiscal-year-and-nights-sold.md §3.1). A minimal test schema without
// the column — or a fresh install — degrades to 12 = calendar year, the pre-spec behaviour.
function getFiscalYearEndMonth(database) {
  try {
    const row = database.prepare('SELECT fiscalYearEndMonth FROM app_settings WHERE id = 1').get();
    return fiscalYearUtil.normaliseEndMonth(row && row.fiscalYearEndMonth);
  } catch {
    return fiscalYearUtil.DEFAULT_END_MONTH;
  }
}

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

const TAX_FACTS_CHUNK = 500;

function createFinanceModel(database) {
  // D-L2-9 — the snapshot of the mode a stay was collected under comes first on a database that has the column.
  const WE_REMIT = weRemitSql(database);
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
  // specs/payments/reservation-refunds.md §3.5 — the tourist tax given back to the guest, in euros and in
  // nights. EVERY means counts here (caisse interne included): « hors comptabilité » excludes money
  // from the turnover, never from what is owed to the commune.
  const hasAddedGuestsTax = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'touristTaxDeclaredWithAddedAmount'); }
    catch { return false; }
  })();
  // Same condition as the SQL of the added-guests rows (specs/tourist-tax/platform-added-guests-tourist-tax.md rules
  // 12, 20, 29): declared, collected, and an addition above what the declared row held. A row ticked
  // before the stamp existed has only the dates to go by. A stamp above the addition stays silent.
  // Rule 26 — a column a minimal test schema may not have.
  const hasDeclaredRowColumn = (() => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'touristTaxDeclaredRow'); }
    catch { return false; }
  })();
  // A platform stay with a brut carries its added guests on rows of their own (rule 12): the tick's row is kept for the other stays.
  const declaredRowOf = (stored) => {
    if (!hasDeclaredRowColumn || !stored.touristTaxDeclaredRow || Number(stored.touristTaxAddedGuestsAmount || 0) > 0) return null;
    // D-L2-9 — the mode the tax was collected under, not today's.
    const mode = modeRowOfSnapshot(stored.touristTaxModeSnapshot) ? stored.touristTaxModeSnapshot : touristTaxModeOf(database, stored.platform);
    if (stored.platformPaidAdults != null && mode !== 'owner') return null;
    try { const snap = JSON.parse(stored.touristTaxDeclaredRow); return snap && Number.isFinite(Number(snap.gross)) ? snap : null; } catch { return null; }
  };
  const hasOwnAddedGuestsRow = (stored) => {
    if (!stored.touristTaxDeclaredAt || !Number(stored.complementPaid || 0)) return false;
    if (stored.touristTaxDeclaredWithAddedAmount != null) {
      return round2(Number(stored.touristTaxAddedGuestsAmount || 0)) > round2(Number(stored.touristTaxDeclaredWithAddedAmount));
    }
    const collectedDay = String(stored.complementPaidDate || addDays(String(stored.endDate).slice(0, 10), -1)).slice(0, 10);
    return collectedDay >= String(stored.touristTaxDeclaredAt).slice(0, 10);
  };
  // Rule 29 — of a row of its own, what the declared row already told the commune: the stamp, and the adults
  // that amount stood for at the stored per-adult figure. An addition left out whole holds neither.
  const toldOfAddition = (stored, addedAdults, addedTax) => {
    const told = hasOwnAddedGuestsRow(stored) ? Number(stored.touristTaxDeclaredWithAddedAmount || 0) : 0;
    return { told, toldAdults: addedTax > 0 ? Math.round((addedAdults * told) / addedTax) : 0 };
  };
  const addedAdultsOf = (stored, rowAdults) => (stored.touristTaxAddedGuestsAdults != null
    ? Number(stored.touristTaxAddedGuestsAdults)
    : Math.max(0, Number(rowAdults || 0) - Number(stored.platformPaidAdults || 0)));
  // specs/tourist-tax/tourist-tax-declaration-month-stay-end.md rule 7 — read from the plan itself: paying an
  // installment leaves balancePaid at 0. A minimal test schema without the table holds no plan.
  const HAS_PLAN_SQL = (() => {
    try {
      database.prepare('SELECT 1 FROM reservation_installments LIMIT 1').get();
      return '(EXISTS (SELECT 1 FROM reservation_installments i WHERE i.reservationId = r.id))';
    } catch { return '(0)'; }
  })();
  // Platform-added-guests-tourist-tax rule 3 (amended 2026-12-09) — a stay a platform remits itself still owes the tax of the guests added since, collected in the complement:
  // once collected, the stay joins the declaration for that addition alone (the platform's own part is not ours).
  const REMITTED_ADDED_SQL = hasAddedGuestsTax
    ? `(NOT ${WE_REMIT} AND COALESCE(r.touristTaxAddedGuestsAmount, 0) > 0 AND r.complementPaid = 1)`
    : '(0)';
  const remittedAddedOnly = (stored) => hasAddedGuestsTax && Number(stored.touristTaxAddedGuestsAmount || 0) > 0
    && Number(stored.complementPaid || 0) === 1 && remittedByPlatform(stored.id);
  // Rule 9 of tourist-tax-declared-checkbox — the negation of WE_REMIT_SQL for one stay. A minimal test schema
  // without the platform tables has no platform to remit anything: the stay is ours.
  const remittedByPlatform = (id) => {
    try {
      return Boolean(database.prepare(`SELECT NOT ${WE_REMIT} AS theirs FROM reservations r WHERE r.id = ?`).get(id).theirs);
    } catch { return false; }
  };
  // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 10 — the same « frozen at 0 € » reading as the extraction (D-HC10).
  const frozenAtZeroStay = (stored) => {
    if (!isTouristTaxFrozen(database, stored)) return false;
    const quote = quoteStoredReservation(database, stored) || {};
    return round2(Number(quote.touristTaxTotal || 0)) === 0;
  };
  const planOfStay = HAS_PLAN_SQL === '(0)' ? null : database.prepare('SELECT 1 FROM reservation_installments WHERE reservationId = ? LIMIT 1');
  // Rule 19 (accounting-books-the-money-collected, D-L2-12) — the nights a refunded tax frees: the refund lines' own reading, less what each gave back of
  // the over-collection (utils/touristTaxFall, the ONE definition the journal reads too).
  const freedNightsOf = (reservationId, nights) => {
    const freed = freedReading(database, reservationId);
    return wholeNightsFreed(freed.quantity, freed.amount, nights, freed.slack);
  };
  // What the refunds took off the tax of the stay so far, in euros: the live total over the nights they freed (the declaration's own prorata).
  const refundedTaxNow = (stored, quote) => {
    const nights = nightsOf(stored.startDate, stored.endDate);
    const gross = round2(Number(quote.touristTaxTotal || 0));
    return nights > 0 ? round2(gross - round2(gross * ((nights - freedNightsOf(stored.id, nights)) / nights))) : 0;
  };
  // The refund made since the tick, as a negative figure: only a refund moves it (a rate that fell keeps its declared row, rule 11).
  const refundedSinceTick = (stored, quote, snap) => round2(-(refundedTaxNow(stored, quote) - Number((snap.row || {}).refundedTaxAmount || 0)));
  const stayHasPlan = (id) => Boolean(planOfStay && planOfStay.get(id));
  // specs/accounting/finance-dashboard-redesign.md §4.1 — optional scoping of the money queries: one logement
  // (rule 3), and the books « as they stood » at a past date for the year-over-year reading (rule 21).
  const scopeSql = ({ propertyId, knownAt } = {}, alias = 'r') => {
    const clauses = [];
    const params = [];
    if (propertyId != null && propertyId !== '') { clauses.push(`${alias}.propertyId = ?`); params.push(Number(propertyId)); }
    if (knownAt) { clauses.push(`DATE(${alias}.createdAt) <= ?`); params.push(knownAt); }
    return { sql: clauses.map((c) => ` AND ${c}`).join(''), params };
  };

  // The platform's payout delay, read once per channel and request (specs/platforms/platform-payout-due-date.md).
  const payoutDueDaysOf = (() => {
    let platforms = null;
    const cache = new Map();
    return (platform) => {
      const key = String(platform || '').toLowerCase();
      if (!cache.has(key)) {
        try {
          platforms = platforms || require('./platformsModel').create(database);
          cache.set(key, platforms.getPayoutDueDays(platform));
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
        overdueItems.push({ kind: `installment:${i.id}`, installmentId: i.id, paidField: null, label: `Échéance ${i.number}/${i.count}`, amount: round2(Number(i.amountCents) / 100), dueDate: i.dueDate });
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
      rows = require('./installmentsModel').buildModel(database)
        .listLate({ cutoff: addDaysToIsoDate(today, -installmentPlan.LATE_AFTER_DAYS), today });
    } catch { rows = []; }
    for (const row of rows) {
      const list = byStay.get(row.reservationId) || [];
      list.push(row);
      byStay.set(row.reservationId, list);
    }
    return byStay;
  }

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

  const model = {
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
          ? '(EXISTS (SELECT 1 FROM reservation_installments i WHERE i.reservationId = r.id))'
          : '(0)';
        const refunded = tableExists('reservation_refund_lines') && tableExists('reservation_refunds')
          ? refundLinesTotalSql('journal', 'book', "rl.lineKey = 'touristTax'")
          : '0';
        // In chunks: SQLite caps the bound parameters of one statement (32 766), a large book must not 500.
        for (let i = 0; i < ids.length; i += TAX_FACTS_CHUNK) {
          const chunk = ids.slice(i, i + TAX_FACTS_CHUNK);
          database.prepare(`SELECT r.id, ${onArrival} AS taxOnArrival, ${plan} AS hasPlan, ${refunded} AS refundedTax
            FROM reservations r WHERE r.id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)
            .forEach((f) => facts.set(f.id, { taxOnArrival: Boolean(f.taxOnArrival), hasPlan: Boolean(f.hasPlan), refundedTax: Number(f.refundedTax || 0) }));
        }
      }
      return reservations.map((r) => ({ ...r, taxInTotal: touristTaxInTotal(r, facts.get(r.id)) }));
    },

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
        FROM reservations r
        WHERE r.kind ${hasCancelledAt ? "IN ('reservation', 'cancelled')" : "= 'reservation'"}${scope.sql}
      `).all(...scope.params);
      const taxed = withTax ? new Map(model.withTouristTaxInTotal(rows).map((r) => [r.id, r.taxInTotal])) : null;
      // The engine's price of each night, one grouped read (specs/accounting/finance-revenue-by-stay-night.md rule 2).
      const weights = new Map();
      if (database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reservation_nights'").get()) {
        database.prepare(`
          SELECT rn.reservationId AS id, rn.date AS date, rn.price AS price
          FROM reservation_nights rn JOIN reservations r ON r.id = rn.reservationId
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
        const ledgerScope = scopeSql({ propertyId }, 'l');
        database.prepare(`SELECT * FROM booking_pace_cancellations l WHERE 1 = 1${ledgerScope.sql}`)
          .all(...ledgerScope.params)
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
        SELECT r.createdAt AS createdAt FROM reservations r
        WHERE r.kind ${hasCancelledAt ? "IN ('reservation', 'cancelled')" : "= 'reservation'"}${scope.sql}
      `).all(...scope.params).map((r) => ({ bookedOn: bookingDayOf(r.createdAt) }));
      const hasLedger = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'booking_pace_cancellations'").get();
      if (hasLedger) {
        const ledgerScope = scopeSql({ propertyId }, 'l');
        database.prepare(`SELECT l.reservationCreatedAt AS createdAt FROM booking_pace_cancellations l WHERE 1 = 1${ledgerScope.sql}`)
          .all(...ledgerScope.params)
          .forEach((l) => days.push({ bookedOn: bookingDayOf(l.createdAt) }));
      }
      return paceStartOf(days);
    },

    getSummary({ from, to, fiscalYear, propertyId, knownAt } = {}) {
      const scope = scopeSql({ propertyId, knownAt });
      const devisScope = scopeSql({ propertyId, knownAt }, 'reservations');
      const operationalScope = scopeSql({ propertyId }, 'reservations');
      const today = todayIso();
      const start = from || today;
      const end = to || '2099-12-31';

      // Selected exercise + the selector's options (specs/accounting/fiscal-year-and-nights-sold.md §3.5).
      const endMonth = getFiscalYearEndMonth(database);
      const exercise = fiscalYearUtil.resolve(endMonth, { key: fiscalYear, today });
      const currentExercise = fiscalYearUtil.containing(endMonth, today);
      const attributionRange = database.prepare(`
        SELECT MIN(${ATTRIBUTION_DATE_SQL}) AS minDate, MAX(${ATTRIBUTION_DATE_SQL}) AS maxDate
        FROM reservations r WHERE r.kind = 'reservation'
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
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
        WHERE r.kind = 'reservation'
          AND ${ATTRIBUTION_DATE_SQL} >= ? AND ${ATTRIBUTION_DATE_SQL} <= ?${scope.sql}
        ORDER BY ${ATTRIBUTION_DATE_SQL}
      `).all(start, end, ...scope.params);

      // Rule 12d — the HT figures only mean something while a stay of the view is under VAT, or the
      // regime in force is: a view of « Sans TVA » stays alone drops them.
      const inForceVat = vatRegimeModel.inForceBlock(database);
      let showHt = !inForceVat || inForceVat.regime === 'subject';
      const vatOf = (r) => {
        const regime = vatRegimeModel.forRow(database, r);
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
        ? database.prepare('SELECT id, name FROM properties WHERE id = ?').all(Number(propertyId))
        : database.prepare(`SELECT id, name FROM properties ${PROPERTY_ORDER_SQL}`).all();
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
        FROM reservations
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
        const stayHt = htOf(r, stay, vatOf(r));
        const settled = isSettled(r);
        const collected = comptaCollected(r);
        const nights = nightsBetween(r.startDate, r.endDate);
        revenueTotal += stay;
        revenueTotalHt += stayHt;
        revenueTotalNights += nights;
        totalCollected += collected;
        const collectedHt = htOf(r, collected, vatOf(r));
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
        FROM reservations r JOIN properties p ON r.propertyId = p.id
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
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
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
      const revenue = this.getSummary({ from: current.from, to: current.to, fiscalYear: current.key }).revenueTotal;
      return {
        current: { key: current.key, label: current.label, revenue },
        next: { key: next.key, label: next.label },
      };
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
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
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
        FROM reservations r
        JOIN clients c ON r.clientId = c.id
        JOIN properties p ON r.propertyId = p.id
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

    // Tourist-tax extraction up to and including the current month (direct bookings only).
    // Future months are still rejected — there's nothing to declare yet.
    getTouristTaxExtraction({ month } = {}) {
      const bounds = getMonthBounds(month);
      if (!bounds) {
        return { ok: false, status: 400, error: 'Mois invalide. Format attendu: YYYY-MM.' };
      }

      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      if (month > currentMonth) {
        return { ok: false, status: 400, error: 'Les mois futurs ne sont pas autorisés.' };
      }

      // The monthly extraction's payload is unchanged (tourist-tax-report-v2 rule 1): `stayAmount` is the report's own column.
      // eslint-disable-next-line no-unused-vars
      const reservations = model.getTouristTaxRows({ start: bounds.start, endExclusive: bounds.endExclusive }).map(({ stayAmount, ...rest }) => rest);

      const byPropertyMap = new Map();
      for (const row of reservations) {
        if (!byPropertyMap.has(row.propertyId)) {
          byPropertyMap.set(row.propertyId, {
            propertyId: row.propertyId,
            propertyName: row.propertyName,
            reservationsCount: 0,
            nightsCount: 0,
            adultNights: 0,
            taxAmount: 0,
            accommodationAmount: 0,
          });
        }
        const aggregate = byPropertyMap.get(row.propertyId);
        // A row of added guests is the same stay and the same nights: only its tax and adults add up. A remitted stay declared for its added guests alone IS a stay of ours (loop 2 root reading).
        if (!row.addedGuestsRow) {
          aggregate.reservationsCount += 1;
          aggregate.nightsCount += row.nightsCount;
        }
        aggregate.adultNights += row.adultNights;
        aggregate.taxAmount = round2(aggregate.taxAmount + row.taxAmount);
        aggregate.accommodationAmount = round2(aggregate.accommodationAmount + row.accommodationAmount);
      }

      const byProperty = Array.from(byPropertyMap.values()).sort((a, b) => a.propertyName.localeCompare(b.propertyName, 'fr'));

      const totalAccommodationAmount = round2(reservations.reduce((sum, row) => sum + row.accommodationAmount, 0));
      const totalRentedNights = reservations.reduce((sum, row) => sum + (row.addedGuestsRow ? 0 : row.nightsCount), 0);
      const totalAdultNights = reservations.reduce((sum, row) => sum + row.adultNights, 0);
      const totalTaxAmount = round2(reservations.reduce((sum, row) => sum + row.taxAmount, 0));

      return {
        ok: true,
        data: {
          month,
          from: bounds.start,
          toExclusive: bounds.endExclusive,
          reservations,
          byProperty,
          totals: {
            reservationsCount: reservations.filter((row) => !row.addedGuestsRow).length,
            rentedNights: totalRentedNights,
            adultNights: totalAdultNights,
            taxAmount: totalTaxAmount,
            accommodationAmount: totalAccommodationAmount,
          },
        },
      };
    },

    // specs/tourist-tax/tourist-tax-report-v2.md rule 38 — D-HC10's « tax frozen at 0 € », one reading for every reader.
    isTaxFrozenAtZero(stored) {
      return frozenAtZeroStay(stored);
    },

    // specs/tourist-tax/tourist-tax-report-v2.md rule 1 — the declaration rows of every stay whose attribution day (the rule of
    // specs/tourist-tax/tourist-tax-declaration-month-stay-end.md) lies in [start, endExclusive): the monthly extraction reads one
    // month of it, the period report any union of months or days. One reading, so both screens show the same row.
    // `undeclaredOnly` (the home's reminder, which reads only what is left to declare): a stay ticked as declared is neither listed nor replayed through the engine.
    getTouristTaxRows({ start, endExclusive, undeclaredOnly = false, onlyReservationId = null } = {}) {
      const onlyStay = onlyReservationId != null ? `AND r.id = ${Number(onlyReservationId)}` : '';
      const selectRows = `
        SELECT
          r.id as reservationId,
          r.propertyId,
          p.name as propertyName,
          c.firstName,
          c.lastName,
          r.startDate,
          r.endDate,
          r.adults,
          r.children,
          r.teens,
          r.babies,
          COALESCE(r.discountPercent, 0) as discountPercent,
          COALESCE(r.extraGuestSurchargeOffered, 0) as extraGuestSurchargeOffered,
          COALESCE(r.touristTaxRate, 0) as storedTaxRate,
          COALESCE(r.touristTaxTotal, 0) as storedTaxAmount,
          COALESCE(p.touristTaxPerDayPerPerson, 0) as propertyTaxRate,
          COALESCE(p.touristTaxMode, 'per_day_per_person') as touristTaxMode,
          COALESCE(p.touristTaxPercentage, 0) as touristTaxPercentage,
          COALESCE(p.touristTaxDepartmentPercentage, 0) as touristTaxDepartmentPercentage,
          COALESCE(p.touristTaxFixedAmount, 0) as touristTaxFixedAmount,
          COALESCE(p.basePriceIncludedGuests, 0) as basePriceIncludedGuests,
          COALESCE(p.extraGuestPrice, 0) as extraGuestPrice,
          MAX(0,
            CAST(
              JULIANDAY(r.endDate) - JULIANDAY(r.startDate)
              AS INTEGER
            )
          ) as nightsCount,
          COALESCE(
            (
              SELECT COUNT(1)
              FROM reservation_nights rn
              WHERE rn.reservationId = r.id
            ),
            0
          ) as nightlyBreakdownCount,
          COALESCE(
            (
            SELECT ROUND(SUM(rn.price), 2)
            FROM reservation_nights rn
            WHERE rn.reservationId = r.id
            ),
            COALESCE(r.totalPrice, 0),
            0
          ) as accommodationRawAmount,
          COALESCE((SELECT SUM(ro.totalPrice) FROM reservation_options ro WHERE ro.reservationId = r.id), 0) as optionsTotal,
          COALESCE((SELECT SUM(rr.totalPrice) FROM reservation_resources rr WHERE rr.reservationId = r.id), 0) as resourcesTotal,
          COALESCE(r.finalPrice, 0) as finalPrice,
          r.touristTaxDeclaredAt as touristTaxDeclaredAt,
          DATE(r.endDate, '-1 day') as lastNightDate,
          -- specs/accounting/finance-data-checks.md rule 18 — the day the WHERE below attaches the row to, so one read
          -- over many months can be split by month. Same three branches, same expressions (pinned by
          -- finance-data-checks.single-pass: every row's day lies in the window it was read for).
          CASE
            WHEN ${HAS_PLAN_SQL} THEN DATE(r.endDate, '-1 day')
            WHEN ${REMITTED_ADDED_SQL} THEN MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day')))
            WHEN NOT ${TAX_ON_ARRIVAL} THEN MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.balancePaidDate), DATE(r.endDate, '-1 day')))
            ELSE MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day')))
          END as declarationDay,
          MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day'))) as addedGuestsDeclarationDay
        FROM reservations r
        JOIN properties p ON p.id = r.propertyId
        JOIN clients c ON c.id = r.clientId
      `;
      const rows = database.prepare(`
        ${selectRows}
        WHERE r.kind = 'reservation'
          ${onlyStay}
          ${undeclaredOnly ? 'AND r.touristTaxDeclaredAt IS NULL' : ''}
          -- specs/tourist-tax/tourist-tax-declaration-month-stay-end.md — the declaration follows the STAY: a stay
          -- is declared in the month of its LAST NIGHT (DATE(endDate,'-1 day')), unless its tax-carrying
          -- échéance is paid LATER → then the payment month (never retroactively into an already-declared
          -- past month). Payment stays a GATE: an unpaid stay never appears, so a never-collected tax is
          -- never remitted. Attribution date = MAX(lastNight, paidDate); a NULL paid date (legacy rows
          -- with the paid flag set) falls back to the last night. Normally the tax rides on the SOLDE →
          -- balancePaidDate; collected on arrival (forced to complement, or a platform mode where WE
          -- collect at arrival) → complementPaidDate.
          -- Rules 7-8 (D14): a stay with a plan has no solde to wait for, so its stay month, whatever is paid.
          AND (
            ( ${HAS_PLAN_SQL}
              AND DATE(r.endDate, '-1 day') >= ?
              AND DATE(r.endDate, '-1 day') < ? )
            OR
            ( NOT ${HAS_PLAN_SQL} AND NOT ${TAX_ON_ARRIVAL} AND NOT ${REMITTED_ADDED_SQL} AND r.balancePaid = 1
              AND MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.balancePaidDate), DATE(r.endDate, '-1 day'))) >= ?
              AND MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.balancePaidDate), DATE(r.endDate, '-1 day'))) < ? )
            OR
            ( NOT ${HAS_PLAN_SQL} AND (${TAX_ON_ARRIVAL} OR ${REMITTED_ADDED_SQL}) AND r.complementPaid = 1
              AND MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day'))) >= ?
              AND MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day'))) < ? )
          )
          AND (${WE_REMIT} OR ${REMITTED_ADDED_SQL})
        ORDER BY p.name, r.startDate, c.lastName, c.firstName
      `).all(start, endExclusive, start, endExclusive, start, endExclusive);

      // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 12 — an added tax collected once the stay's row
      // was declared is told to the commune on a row of its own, in the month it was collected.
      const addedGuestsRows = !hasAddedGuestsTax ? [] : database.prepare(`
        ${selectRows}
        WHERE r.kind = 'reservation'
          AND COALESCE(r.touristTaxAddedGuestsAmount, 0) > 0
          AND r.complementPaid = 1
          AND r.touristTaxDeclaredAt IS NOT NULL
          AND CASE WHEN r.touristTaxDeclaredWithAddedAmount IS NULL
                THEN COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day')) >= DATE(r.touristTaxDeclaredAt)
                ELSE ROUND(r.touristTaxAddedGuestsAmount, 2) > ROUND(r.touristTaxDeclaredWithAddedAmount, 2) END
          AND MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day'))) >= ?
          AND MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day'))) < ?
        ORDER BY p.name, r.startDate, c.lastName, c.firstName
      `).all(start, endExclusive);

      // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 11 (D-L2-8) — a stay ticked « Déclarée » whose tax moved afterwards (a party
      // correction, « Recalculer ») keeps the row it declared; what was collected since is a row of its own, like the added guests' one.
      // Round 3 (verifier pass 1, item 4) — « collected since » is a complement (or the end-of-stay one) paid on or after the tick day: a complement paid BEFORE the
      // change proves nothing about the difference (owner mode, tax forced to the complement), which waits for its own collection like a direct stay's.
      const collectedSinceDay = `(CASE
          WHEN r.endOfStayComplementPaid = 1 AND COALESCE(DATE(r.endOfStayComplementPaidDate), DATE(r.endDate, '-1 day')) >= DATE(r.touristTaxDeclaredAt)
            THEN COALESCE(DATE(r.endOfStayComplementPaidDate), DATE(r.endDate, '-1 day'))
          WHEN r.complementPaid = 1 AND COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day')) >= DATE(r.touristTaxDeclaredAt)
            THEN COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day'))
        END)`;
      // Round 4 tourist-tax-e6 — a tax refund made on or after the tick is a change of the tax too: its day attaches the signed row.
      const refundedSinceDay = hasRefundTables ? `(SELECT MAX(DATE(rf.refundDate)) FROM reservation_refunds rf JOIN reservation_refund_lines rl ON rl.refundId = rf.id
          WHERE rf.reservationId = r.id AND rl.bucket = 'touristTax' AND DATE(rf.refundDate) >= DATE(r.touristTaxDeclaredAt))` : 'NULL';
      const changeCollectedDay = `(CASE WHEN ${refundedSinceDay} IS NOT NULL AND (${collectedSinceDay} IS NULL OR ${refundedSinceDay} > ${collectedSinceDay})
          THEN ${refundedSinceDay} ELSE ${collectedSinceDay} END)`;
      const changedRows = !hasDeclaredRowColumn ? [] : database.prepare(`
        ${selectRows}
        WHERE r.kind = 'reservation'
          ${onlyStay}
          AND r.touristTaxDeclaredAt IS NOT NULL
          AND r.touristTaxDeclaredRow IS NOT NULL
          AND COALESCE(r.touristTaxAddedGuestsAmount, 0) = 0
          AND ${WE_REMIT}
          AND ${changeCollectedDay} IS NOT NULL
          AND MAX(DATE(r.endDate, '-1 day'), ${changeCollectedDay}) >= ?
          AND MAX(DATE(r.endDate, '-1 day'), ${changeCollectedDay}) < ?
        ORDER BY p.name, r.startDate, c.lastName, c.firstName
      `).all(start, endExclusive);

      // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 14 — this page does NOT re-derive the
      // tax from SQL any more: it REPLAYS THE PRICING ENGINE on each stay, from the very inputs the
      // fiche replays (`buildReservationEngineInput`). It used to keep its own arithmetic —
      // accommodation after discount, its own surcharge handling, its own base — and that arithmetic
      // drifted: the same stay could be validated at 13,05 € on its fiche and declared 14,85 € here.
      // One stay, one amount, one engine. What stays this page's own business is WHICH stays it lists
      // (the attribution month, the payment gate, the platform mode) and the refunded-nights prorata.
      const listedIds = [...rows, ...addedGuestsRows, ...changedRows].map((row) => row.reservationId);
      // specs/tourist-tax/tourist-tax-report-v2.md rule 46 (review V2-8) — in chunks of TAX_FACTS_CHUNK: SQLite caps the bound
      // parameters of one statement (32 766), a long window must not 500.
      const storedById = new Map();
      for (let i = 0; i < listedIds.length; i += TAX_FACTS_CHUNK) {
        const chunk = listedIds.slice(i, i + TAX_FACTS_CHUNK);
        database.prepare(`SELECT * FROM reservations WHERE id IN (${chunk.map(() => '?').join(', ')})`)
          .all(...chunk)
          .forEach((r) => storedById.set(Number(r.id), r));
      }
      // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-12 — the fiche freezes a tax the
      // guest has paid or the operator has declared, and shows the base it was frozen with. Same rule
      // here, decided by the same helper, or the declaration would drift away from the fiches it
      // declares — which is exactly what the recomputed base did.

      return rows
        .map((row) => {
          const stored = storedById.get(Number(row.reservationId));
          if (!stored) return null;
          const nightsCount = Number(row.nightsCount || 0);
          const adults = Number(row.adults || 0);
          const children = Number(row.children || 0);
          const teens = Number(row.teens || 0);
          // specs/tourist-tax/tourist-tax-declaration-month-stay-end.md rule 7 — paying an installment freezes nothing, so a plan's
          // row reads the stored tax, the figure its tick pins: what the operator tells the commune does not move on it.
          const quote = quoteStoredReservation(database, stored, stayHasPlan(stored.id) ? {
            freezeTouristTax: true,
            frozenTouristTaxTotal: stored.touristTaxTotal,
            frozenTouristTaxRate: stored.touristTaxRate,
            frozenTouristTaxBaseHt: stored.touristTaxFrozenBaseHt,
            frozenTouristTaxOccupants: stored.touristTaxFrozenOccupants,
            frozenTouristTaxAt: stored.touristTaxFrozenAt,
          } : {});
          const isPercentageMode = String(row.touristTaxMode || '').startsWith('percentage');
          // specs/tourist-tax/platform-added-guests-tourist-tax.md rules 11-12 — the added tax counts here once
          // collected, unless that came after this row was declared: it then has a row of its own.
          const addedTax = round2(Number(quote.touristTaxAddedGuestsAmount || 0));
          const addedTaxKeptOut = addedTax > 0
            && (!Number(stored.complementPaid || 0) || hasOwnAddedGuestsRow(stored));
          // Rule 29 — what this row already told of the addition stays on it; only the rest has left.
          const { told, toldAdults } = toldOfAddition(stored, addedAdultsOf(stored, row.adults), addedTax);
          // A stay the platform remits itself is declared for its added guests alone: their adults, no base of the stay.
          const addedOnly = remittedAddedOnly(stored);
          const taxedAdults = addedOnly ? (addedTaxKeptOut ? toldAdults : addedAdultsOf(stored, row.adults))
            : addedTaxKeptOut
              ? Number(quote.platformPaidAdults ?? quote.touristTaxAdultsCount ?? 0) + toldAdults
              : Number(quote.touristTaxAdultsCount || 0);

          // specs/payments/reservation-refunds.md §3.5 rules 29–31 — a refunded tourist tax is a night the guest
          // did not spend: that night leaves the declaration, and with it its taxable person-nights and
          // its share of the tax.
          //
          // What is deducted is the NIGHT, and the amount follows from it — never the refunded euros
          // themselves. Two reasons: the page recomputes the tax from the property's current rate (it
          // may differ by cents from what was billed), so subtracting a foreign amount would break its
          // own `taxe = nuitées × tarif` arithmetic; and what is owed to the commune depends on nights
          // occupied, not on what the operator kept. A goodwill refund too small to free a whole night
          // therefore changes nothing here.
          const refundedTaxNights = freedNightsOf(row.reservationId, nightsCount);
          const declaredNights = Math.max(0, nightsCount - refundedTaxNights);
          const declaredAdultNights = Math.max(
            0,
            taxedAdults * Math.max(0, Number(quote.touristTaxNights || 0) - refundedTaxNights),
          );
          // The tax the fiche shows: frozen on a past stay, recomputed live otherwise.
          const grossTaxAmount = round2(Number(quote.touristTaxTotal || 0) - (addedTaxKeptOut ? addedTax - told : 0));
          // specs/tourist-tax/tourist-tax-declaration-month-stay-end.md rule 9 (D-HC10, 2026-11-06) — a tax frozen at 0 € is never
          // ours to remit: the stay leaves the declaration (both pages, the synthesis, the data checks).
          if (round2(Number(quote.touristTaxTotal || 0)) === 0 && isTouristTaxFrozen(database, stored)) return null;
          const grossAdultNights = taxedAdults * Number(quote.touristTaxNights || 0);
          // Pro-rated on the nights: exact for the per-night modes, the natural share for the
          // percentage ones (where the tax isn't night-linear).
          const declaredTaxAmount = nightsCount > 0
            ? round2(grossTaxAmount * (declaredNights / nightsCount))
            : grossTaxAmount;
          // The annotation reports the declaration's own deduction, so the row always reads
          // « net + retiré = brut » to the cent.
          const refundedTaxAmount = round2(grossTaxAmount - declaredTaxAmount);

          const reservationName = `${row.firstName || ''} ${row.lastName || ''}`.trim();
          const built = {
            reservationId: row.reservationId,
            propertyId: row.propertyId,
            propertyName: row.propertyName,
            reservationName,
            startDate: row.startDate,
            endDate: row.endDate,
            lastNightDate: row.lastNightDate,
            declarationDay: row.declarationDay,
            touristTaxDeclaredAt: row.touristTaxDeclaredAt || null,
            declarable: isTouristTaxDeclarable(database, stored),
            adults: addedTaxKeptOut || addedOnly ? taxedAdults : adults,
            children: addedOnly ? 0 : children + teens,
            // The platform's row carries the minors it sold; this row is for the added guests alone (their adults only).
            ...(addedOnly ? { addedOnly: true } : {}),
            // Net of the refunded nights — these are the figures to declare.
            nightsCount: declaredNights,
            adultNights: declaredAdultNights,
            // The per-adult-per-night rate the amount above actually reflects. Derived rather than
            // read from the quote because a FROZEN stay pins `touristTaxUnitAmount` to the stored
            // `touristTaxRate`, which on a percentage property holds the PERCENTAGE (5), not a rate
            // in euros. Identical to the engine's value in every live case.
            taxRate: grossAdultNights > 0
              ? round2(grossTaxAmount / grossAdultNights)
              : round2(Number(quote.touristTaxUnitAmount || 0)),
            taxAmount: declaredTaxAmount,
            // …and what was taken out, so the row can say why (spec §6, « ligne annotée »).
            refundedTaxNights,
            refundedTaxAmount,
            // In percentage mode this column IS the tax base (specs/payments/reservation-refunds.md §6 already
            // called it that): the accommodation the fiche divides by the nights, net of the services
            // included in the rate, HT. Elsewhere no price enters the tax, so it stays the plain
            // accommodation the guest was charged, HT.
            accommodationAmount: addedOnly ? 0 : isPercentageMode
              ? round2(Number(quote.touristTaxBaseHt || 0))
              : netFirst(Number(quote.totalPrice || 0), Number(quote.vatPercentageAccommodation || 0)).net,
            // specs/tourist-tax/tourist-tax-list-readable-columns.md rule 5 — what the stay's nights cost the guest, HT, without options nor
            // extra-guest supplement: the tax base before its deductions, net of the accommodation VAT, pro-rated on the declared nights.
            stayAmount: addedOnly ? null : round2(
              netFirst(Number(quote.stayAccommodationPaid || 0), Number(quote.vatPercentageAccommodation || 0)).net
                * (nightsCount > 0 ? declaredNights / nightsCount : 1),
            ),
            // What the rate covered and therefore left the BASE. Zero outside percentage mode, where
            // there is no base for it to leave: the engine still computes it, it just plays no part.
            includedServicesDeduction: isPercentageMode && !addedOnly
              ? round2(Number(quote.touristTaxIncludedInRateDeduction || 0))
              : 0,
            // What the commune's percentage form asks for: the cost of one night, per occupant, HT.
            // Null outside percentage mode, where no price enters the tax at all.
            nightPricePerOccupantHt: isPercentageMode && !addedOnly
              ? round2(Number(quote.touristTaxPerOccupantNightPriceHt || 0))
              : null,
          };
          // Rule 26 — what the tick told the commune is kept whole once the stay's tax moved: the new amount is never shown as declared.
          const snap = !addedOnly && !addedTaxKeptOut ? declaredRowOf(stored) : null;
          // Round 4 tourist-tax-e6 — nor is a refund made since the tick shown as declared: the net tax is compared too.
          const kept = snap && (Math.abs(grossTaxAmount - Number(snap.gross)) > 0.005 || Math.abs(declaredTaxAmount - Number((snap.row || {}).taxAmount)) > 0.005) ? snap.row : null;
          return kept ? { ...built, ...kept } : built;
        })
        .filter(Boolean)
        .concat(addedGuestsRows.map((row) => {
          const stored = storedById.get(Number(row.reservationId));
          const quote = quoteStoredReservation(database, stored);
          const nightsCount = Number(row.nightsCount || 0);
          const refundedTaxNights = freedNightsOf(row.reservationId, nightsCount);
          const declaredNights = Math.max(0, nightsCount - refundedTaxNights);
          const wholeAddition = round2(Number(quote.touristTaxAddedGuestsAmount || 0));
          // Rule 21 — who the stored amount is for, not who is on the fiche today. Nobody (a gap of rule 5):
          // the amount alone, no person-night to tell the commune. Rule 29 — and only what the declared row left out.
          const wholeAdults = addedAdultsOf(stored, row.adults);
          const { told, toldAdults } = toldOfAddition(stored, wholeAdults, wholeAddition);
          const addedTax = round2(wholeAddition - told);
          const addedAdults = Math.max(0, wholeAdults - toldAdults);
          const declaredTaxAmount = nightsCount > 0 ? round2(addedTax * (declaredNights / nightsCount)) : addedTax;
          const noGuestAdded = addedAdults === 0;
          return {
            reservationId: row.reservationId,
            addedGuestsRow: true,
            ...(noGuestAdded ? { noGuestAdded: true } : {}),
            propertyId: row.propertyId,
            propertyName: row.propertyName,
            reservationName: `${row.firstName || ''} ${row.lastName || ''}`.trim(),
            startDate: row.startDate,
            endDate: row.endDate,
            lastNightDate: row.lastNightDate,
            declarationDay: row.addedGuestsDeclarationDay,
            touristTaxDeclaredAt: stored.touristTaxAddedGuestsDeclaredAt || null,
            declarable: isTouristTaxDeclarable(database, stored),
            adults: noGuestAdded ? null : addedAdults,
            children: noGuestAdded ? null : 0,
            nightsCount: declaredNights,
            adultNights: personNights(addedAdults, declaredNights),
            taxRate: noGuestAdded ? null : round2(unitFromTotal(addedTax, nightsCount, addedAdults)),
            taxAmount: declaredTaxAmount,
            refundedTaxNights,
            refundedTaxAmount: round2(addedTax - declaredTaxAmount),
            // The stay's base was declared with its row: this one only tells the commune the difference.
            accommodationAmount: 0,
            includedServicesDeduction: 0,
            nightPricePerOccupantHt: null,
          };
        }))
        .concat(changedRows.map((row) => {
          const stored = storedById.get(Number(row.reservationId));
          const snap = stored && declaredRowOf(stored);
          if (!snap) return null;
          const quote = quoteStoredReservation(database, stored);
          const diff = round2(round2(Number(quote.touristTaxTotal || 0)) - Number(snap.gross));
          const nightsCount = Number(row.nightsCount || 0);
          const refundedTaxNights = freedNightsOf(row.reservationId, nightsCount);
          const declaredNights = Math.max(0, nightsCount - refundedTaxNights);
          // Round 4 tourist-tax-e6 — a refund made since the tick: the part no longer owed is a SIGNED row of its own (negative), told or not like a rise.
          if (!(diff > 0.005)) {
            const fall = refundedSinceTick(stored, quote, snap);
            if (!(fall < -0.005)) return null;
            const toldFall = Number(snap.toldFall || 0);
            const fallWhole = fall >= toldFall - 0.005;
            const shownFall = fallWhole ? fall : round2(fall - toldFall);
            return {
              reservationId: row.reservationId,
              addedGuestsRow: true,
              noGuestAdded: true,
              propertyId: row.propertyId,
              propertyName: row.propertyName,
              reservationName: `${row.firstName || ''} ${row.lastName || ''}`.trim(),
              startDate: row.startDate,
              endDate: row.endDate,
              lastNightDate: row.lastNightDate,
              declarationDay: row.addedGuestsDeclarationDay,
              touristTaxDeclaredAt: fallWhole ? (stored.touristTaxAddedGuestsDeclaredAt || null) : null,
              declarable: isTouristTaxDeclarable(database, stored),
              adults: null,
              children: null,
              nightsCount: refundedTaxNights > 0 ? refundedTaxNights : nightsCount,
              adultNights: 0,
              taxRate: null,
              taxAmount: shownFall,
              refundedTaxNights: 0,
              refundedTaxAmount: 0,
              accommodationAmount: 0,
              includedServicesDeduction: 0,
              nightPricePerOccupantHt: null,
            };
          }
          const told = Number(snap.told || 0);
          const declaredWhole = diff <= told + 0.005;
          const shown = declaredWhole ? diff : round2(diff - told);
          const declaredTaxAmount = nightsCount > 0 ? round2(shown * (declaredNights / nightsCount)) : shown;
          return {
            reservationId: row.reservationId,
            addedGuestsRow: true,
            noGuestAdded: true,
            propertyId: row.propertyId,
            propertyName: row.propertyName,
            reservationName: `${row.firstName || ''} ${row.lastName || ''}`.trim(),
            startDate: row.startDate,
            endDate: row.endDate,
            lastNightDate: row.lastNightDate,
            declarationDay: row.addedGuestsDeclarationDay,
            touristTaxDeclaredAt: declaredWhole ? (stored.touristTaxAddedGuestsDeclaredAt || null) : null,
            declarable: isTouristTaxDeclarable(database, stored),
            adults: null,
            children: null,
            nightsCount: declaredNights,
            adultNights: personNights(0, declaredNights),
            taxRate: null,
            taxAmount: declaredTaxAmount,
            refundedTaxNights,
            refundedTaxAmount: round2(shown - declaredTaxAmount),
            accommodationAmount: 0,
            includedServicesDeduction: 0,
            nightPricePerOccupantHt: null,
          };
        }).filter(Boolean))
        // `nightsCount` is the NET figure: a stay whose tourist tax was refunded night after night
        // until nothing is left simply leaves the declaration — there is nothing to remit for it
        // (specs/payments/reservation-refunds.md §3.5 rule 31).
        .filter((row) => row.nightsCount > 0)
        // specs/accounting/finance-data-checks.md rule 18 — the attachment day rides along for a reader splitting a long window
        // by month, non-enumerable: the monthly payload stays key for key (tourist-tax-report-v2 rule 1).
        .map((row) => {
          const { declarationDay, ...rest } = row;
          return Object.defineProperty(rest, 'declarationDay', { value: declarationDay, enumerable: false });
        });
    },

    // specs/tourist-tax/tourist-tax-declared-checkbox.md §3 — the operator ticks « Déclarée » on the extraction page.
    // declared=true stamps the server clock (so we know WHEN it was declared); declared=false clears it.
    // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 12 — `addedGuests` ticks the added-guests row alone.
    // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 8 (D16) — a new tick waits for a stay paid and over; a tick
    // sent back and an untick pass.
    setTouristTaxDeclared({ reservationId, declared, addedGuests = false, propertyId = null } = {}) {
      const id = Number(reservationId);
      if (!Number.isInteger(id) || id <= 0) {
        return { ok: false, status: 400, error: 'Réservation invalide.' };
      }
      const stored = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'reservation'").get(id);
      if (!stored) {
        return { ok: false, status: 404, error: 'Réservation introuvable.' };
      }
      const notDeclarable = { ok: false, status: 409, code: 'TOURIST_TAX_NOT_DECLARABLE', error: 'Déclarable une fois le séjour payé et terminé.' };
      // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 9 — a stay whose platform remits the tax itself is not ours to tick
      // (read from the platform's mode); taking a stored tick off stays possible.
      // V1-2 — only a NEW tick is judged here: a tick sent back unchanged passes (rule 8), whatever the mode now.
      // specs/reservations/domain-privatization.md rule 19bis — a stay split per property keeps « Déclaré » per property row.
      const splitPart = propertyId != null && !addedGuests
        ? (touristTaxSplitOf(id) || []).find((part) => Number(part.propertyId) === Number(propertyId)) : null;
      if (propertyId != null && !addedGuests && !splitPart) return { ok: false, status: 404, error: 'Ligne de déclaration introuvable.' };
      // Rule 19bis (privatization-e1) — the « Complément de taxe de séjour » of one property row of a split stay.
      const splitAdded = propertyId != null && addedGuests
        ? (touristTaxSplitOf(id) || []).find((part) => Number(part.propertyId) === Number(propertyId)) : null;
      if (propertyId != null && addedGuests && !splitAdded && (touristTaxSplitOf(id) || []).length) return { ok: false, status: 404, error: 'Ligne de déclaration introuvable.' };
      const alreadyTicked = Boolean(splitPart ? splitPart.declaredAt : addedGuests ? stored.touristTaxAddedGuestsDeclaredAt : stored.touristTaxDeclaredAt);
      if (declared && !alreadyTicked && remittedByPlatform(id) && !(!addedGuests && remittedAddedOnly(stored))) {
        return { ok: false, status: 400, code: 'TOURIST_TAX_REMITTED_BY_PLATFORM', error: 'La plateforme reverse elle-même cette taxe.' };
      }
      if (declared && !alreadyTicked && !addedGuests && frozenAtZeroStay(stored)) {
        // Rule 10 (D-HC10, review V1-6) — a stay no list shows cannot be ticked; untick stays possible.
        return { ok: false, status: 400, code: 'TOURIST_TAX_NOTHING_TO_DECLARE', error: 'Aucune taxe à déclarer pour ce séjour.' };
      }
      if (splitAdded) {
        const change = splitChangeOf(splitAdded, stored);
        if (declared && !(change.diffCents > 0 && change.collectedDay && change.shownCents > 0)) {
          return { ok: false, status: 409, error: 'Aucun complément de taxe à déclarer.' };
        }
        if (declared && !change.declaredWhole && !isTouristTaxDeclarable(database, stored)) return notDeclarable;
        const at = markSplitDeclared(id, propertyId, declared, { added: true, toldCents: declared ? change.diffCents : 0 });
        return { ok: true, data: { declaredAt: at } };
      }
      if (splitPart) {
        if (declared && !alreadyTicked && !isTouristTaxDeclarable(database, stored)) return notDeclarable;
        return { ok: true, data: { declaredAt: markSplitDeclared(id, propertyId, declared) } };
      }
      if (addedGuests) {
        if (!hasAddedGuestsTax) return { ok: false, status: 400, error: 'Réservation invalide.' };
        // Rule 22 — a screen left open can show a row the server no longer lists.
        // Round 4 tourist-tax-e6 — signed: a rise collected since the tick (> 0), or a refund made since (< 0).
        const changeDiff = () => {
          const snap = declaredRowOf(stored);
          if (!snap || Number(stored.touristTaxAddedGuestsAmount || 0) > 0) return 0;
          const quote = quoteStoredReservation(database, stored);
          const rise = round2(round2(Number(quote.touristTaxTotal || 0)) - Number(snap.gross));
          if (rise > 0.005) return Number(stored.complementPaid || 0) ? rise : 0;
          const fall = refundedSinceTick(stored, quote, snap);
          return fall < -0.005 ? fall : 0;
        };
        if (declared && !(Number(stored.touristTaxAddedGuestsAmount || 0) > 0 && hasOwnAddedGuestsRow(stored)) && !(Math.abs(changeDiff()) > 0.005)) {
          return { ok: false, status: 409, error: 'Aucun complément de taxe à déclarer.' };
        }
        if (declared && !stored.touristTaxAddedGuestsDeclaredAt && !isTouristTaxDeclarable(database, stored)) return notDeclarable;
        database.prepare(`UPDATE reservations SET touristTaxAddedGuestsDeclaredAt = ${declared ? "COALESCE(touristTaxAddedGuestsDeclaredAt, datetime('now'))" : 'NULL'}, updatedAt = datetime('now') WHERE id = ?`).run(id);
        // Rule 26 — what this tick told of the change since the stay's own tick: a later change is the rest.
        const snap = declaredRowOf(stored);
        if (snap && !(Number(stored.touristTaxAddedGuestsAmount || 0) > 0)) {
          const diff = changeDiff();
          const told = declared ? (diff >= 0 ? { told: Math.max(Number(snap.told || 0), diff) } : { toldFall: Math.min(Number(snap.toldFall || 0), diff) }) : { told: 0, toldFall: 0 };
          database.prepare('UPDATE reservations SET touristTaxDeclaredRow = ? WHERE id = ?').run(JSON.stringify({ ...snap, ...told }), id);
        }
        const row = database.prepare('SELECT touristTaxAddedGuestsDeclaredAt AS at FROM reservations WHERE id = ?').get(id);
        return { ok: true, data: { declaredAt: row.at || null } };
      }
      if (declared) {
        if (!stored.touristTaxDeclaredAt && !isTouristTaxDeclarable(database, stored)) return notDeclarable;
        // Rules 20, 25 — what this tick told the commune, once: a tick repeated from a stale tab changes nothing.
        database.prepare("UPDATE reservations SET touristTaxDeclaredAt = COALESCE(touristTaxDeclaredAt, datetime('now')), updatedAt = datetime('now') WHERE id = ?").run(id);
        if (hasDeclaredRowColumn && !stored.touristTaxDeclaredAt) {
          // Rule 26 — the row this tick tells the commune, kept: the stay's tax may move afterwards, the declared part never does.
          const main = model.getTouristTaxRows({ start: '0000-01-01', endExclusive: '9999-12-31', onlyReservationId: id }).find((r) => !r.addedGuestsRow);
          if (main) {
            const { adults, children, nightsCount, adultNights, taxRate, taxAmount, accommodationAmount, includedServicesDeduction,
              nightPricePerOccupantHt, refundedTaxNights, refundedTaxAmount, stayAmount } = main;
            const gross = round2(Number(quoteStoredReservation(database, stored).touristTaxTotal || 0));
            database.prepare('UPDATE reservations SET touristTaxDeclaredRow = ? WHERE id = ?').run(JSON.stringify({
              gross, told: 0,
              row: { adults, children, nightsCount, adultNights, taxRate, taxAmount, accommodationAmount, includedServicesDeduction, nightPricePerOccupantHt, refundedTaxNights, refundedTaxAmount, stayAmount },
            }), id);
          }
        }
        if (hasAddedGuestsTax && !stored.touristTaxDeclaredAt) {
          const heldAddition = Number(stored.complementPaid || 0) ? round2(Number(stored.touristTaxAddedGuestsAmount || 0)) : 0;
          database.prepare('UPDATE reservations SET touristTaxDeclaredWithAddedAmount = ? WHERE id = ?').run(heldAddition, id);
        }
      } else {
        database.prepare("UPDATE reservations SET touristTaxDeclaredAt = NULL, updatedAt = datetime('now') WHERE id = ?").run(id);
        if (hasDeclaredRowColumn) database.prepare('UPDATE reservations SET touristTaxDeclaredRow = NULL, touristTaxAddedGuestsDeclaredAt = NULL WHERE id = ?').run(id);
        if (hasAddedGuestsTax) {
          database.prepare('UPDATE reservations SET touristTaxDeclaredWithAddedAmount = NULL, touristTaxAddedGuestsDeclaredAt = NULL WHERE id = ?').run(id);
        }
      }
      const declaredAt = database.prepare('SELECT touristTaxDeclaredAt FROM reservations WHERE id = ?').get(id).touristTaxDeclaredAt || null;
      return { ok: true, data: { declaredAt } };
    },
  };
  for (const [name, value] of Object.entries(model)) if (typeof value === 'function') model[name] = withSaleReader(value);

  return model;
}

const defaultModel = createFinanceModel(db);
defaultModel.buildModel = createFinanceModel;
// Shared with the dashboard model (specs/accounting/finance-dashboard-redesign.md §4.1), which composes this one
// and must never re-derive a stay's revenue or nights on its own.
defaultModel.helpers = { totalSejour, nightsBetween, getFiscalYearEndMonth, htAmount, todayIso, TAX_ON_ARRIVAL_SQL, WE_REMIT_SQL, taxOnArrivalSql, weRemitSql };

module.exports = defaultModel;
