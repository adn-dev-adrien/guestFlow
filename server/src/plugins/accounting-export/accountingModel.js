/**
 * Accounting model — DB access layer for the monthly accounting export.
 *
 * One "encaissement" = one deposit or one balance whose **paid date** falls in the selected month.
 * For each, we fetch the underlying reservation + client + property and derive the per-bucket
 * HT/VAT from the STORED row money (finalPrice + persisted line totals) — never from a recomputed
 * pricing-engine quote, whose rules may have drifted since the booking was paid
 * (specs/accounting/accounting-encaissement-effective-percent.md). The pure `accountingExport` util takes
 * this shape and produces the balanced journal lines (see utils/accountingExport.js).
 *
 * Scope (spec §3.4):
 * - Reservations only, devis never exported — including the ones cancelled for non-payment
 *   (`kind='cancelled'`), whose already-booked encaissements must keep their original month
 *   (specs/payments/payment-schedule-and-cancellation.md §3.6 rule 34).
 * - Caution is excluded entirely (handled by ignoring `caution*` fields).
 * - Tourist tax never hits a revenue account: it rides the 46710000 pass-through line, entirely
 *   on the solde entry (specs/tourist-tax/tourist-tax-on-solde.md) — or on the complement when the routing
 *   sends it there (owner-collect platforms / `touristTaxInComplement`).
 *
 * Factory `create(db, { settings })`; the plugin builds it on `ctx.db`. The money it reads is core
 * data: this model never writes (specs/plugins/plugins-phase-2-hosts.md rule 19).
 */

const sdk = require('../sdk');
const accountPlan = require('./accountPlan');
const commissionPeriods = require('./commissionPeriods');
const { createAccountSettings, readTtcSplitFrom, readStayClosingFrom, readCsvExports } = require('./settings');
const { csvJournal } = require('./accountingExport');

const { isPlatformCollectingTouristTax } = sdk.coreModule('pricing');
const vatRegimeModel = sdk.coreModule('vatRegimeModel');
const { buildPerLineData, splitByDestination } = sdk.coreModule('storedMoneySplit');
const { createModel: createRefundsModel } = sdk.coreModule('refundsModel');
const { buildModel: buildCompensationsModel } = sdk.coreModule('cancellationCompensationsModel');
const { buildModel: buildPenaltiesModel } = sdk.coreModule('platformPenaltiesModel');
const { buildModel: buildSettlementsModel } = sdk.coreModule('paymentSettlementsModel');
const {
  bookedBucketSplit, round2, netOfTtc: bookedNetOfTtc, computeBucketTtcsFromContribs,
} = sdk.coreModule('legacyBucketSplit');
const {
  create: createAccountingOutput, buildStandaloneEntry, buildPenaltyEntry, buildCompensationEntry,
} = sdk.coreModule('accountingOutput');
const {
  buildRefundEntry, isAdjustedLine, closeStayBooks: closeBooksOf,
} = sdk.coreModule('refundJournal');

// The entry builders and the sale entries are the core's `AccountingOutput`; this model reads the stored data they need.
const {
  buildEntry, buildInstallmentEntry, buildEndOfStayEntry, bookedShareOf, soldeBooksShareOf, scaleEntry, addSaleLegs, saleEntries, receiptCutOf, cutRefund,
} = createAccountingOutput({ accountPlan });
const extraSale = sdk.coreModule('extraSale');
const { DEFAULT_COMMISSION_ACCOUNT, PLATFORM_PENALTY_ACCOUNT } = accountPlan;

// `settings` — the export's account and VAT settings (./settings), bound to `database` by default.
function createAccountingModel(database, { settings = createAccountSettings(database) } = {}) {
  // Mid-stay columns (specs/sas/mid-stay-extras-to-end-of-stay-complement.md). Guarded like the
  // reservationsModel ones so a minimal test schema without them degrades to the legacy attribution
  // (nothing sold mid-stay) instead of failing the query.
  const hasReservationColumn = (name) => {
    try { return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === name); }
    catch { return false; }
  };
  const midStayCols = [
    hasReservationColumn('endOfStayComplementDetail') ? 'r.endOfStayComplementDetail' : "NULL AS endOfStayComplementDetail",
    hasReservationColumn('arrivalExtrasBaseline') ? 'r.arrivalExtrasBaseline' : 'NULL AS arrivalExtrasBaseline',
    hasReservationColumn('midStaySettledNotes') ? 'r.midStaySettledNotes' : 'NULL AS midStaySettledNotes',
    // specs/sas/adjustable-complement-amounts.md §3.6 — the ventilation the fiche stored for an adjusted
    // complement. Absent (or NULL) → the postes are derived exactly as before.
    hasReservationColumn('complementAllocation') ? 'r.complementAllocation' : 'NULL AS complementAllocation',
  ].join(', ');
  // specs/sas/collect-stay-payment-at-check-in.md §3.4 rule 17 — a stay collected at the door in the
  // caisse interne is off the books, exactly like a cash complement. Guarded the same way: a schema
  // without the columns reads 0 = « nothing was collected in cash », i.e. the legacy behaviour.
  const stayCashCols = [
    hasReservationColumn('depositPaidCash') ? 'COALESCE(r.depositPaidCash, 0) AS depositPaidCash' : '0 AS depositPaidCash',
    hasReservationColumn('balancePaidCash') ? 'COALESCE(r.balancePaidCash, 0) AS balancePaidCash' : '0 AS balancePaidCash',
  ].join(', ');
  // specs/payments/single-payment-at-check-in.md §3.3 rule 12 — the collection this entry belonged to. It
  // changes nothing about WHICH entries are emitted nor what they contain: the ventilation stays per
  // bucket (different revenue accounts, different VAT rates). It only lets the reading side say
  // « these two were one payment ».
  const paymentGroupCol = hasReservationColumn('arrivalPaymentGroup')
    ? 'r.arrivalPaymentGroup' : 'NULL AS arrivalPaymentGroup';
  // specs/sas/arrival-payment-detail-and-adjustment.md §3.4 — what the guest actually handed over for that
  // one payment, when it differs from the buckets: a réduction accordée, or a pourboire. Each gets its
  // own entry, stamped with the same group, so the card reads « voilà ce qui a été encaissé ».
  const addedGuestsTaxCol = hasReservationColumn('touristTaxAddedGuestsAmount')
    ? 'r.touristTaxAddedGuestsAmount'
    : '0 AS touristTaxAddedGuestsAmount';
  // specs/tourist-tax/per-platform-tourist-tax-three-way.md rule 6 (D-L2-9) — the mode a platform stay's tax was collected under.
  const taxModeCol = hasReservationColumn('touristTaxModeSnapshot')
    ? 'r.touristTaxModeSnapshot'
    : 'NULL AS touristTaxModeSnapshot';
  const platformGrossCol = hasReservationColumn('platformGrossAmount')
    ? 'r.platformGrossAmount'
    : 'NULL AS platformGrossAmount';
  // pricing-components rules 61-63 (owner 2026-11-15) — the stays booked once 4.2.0 is installed cut their receipts over their sale lines.
  const readsSaleLinesCol = hasReservationColumn('readsSaleLines') ? 'r.readsSaleLines' : '0 AS readsSaleLines';
  const saleLinesOf = (row) => {
    try { return (extraSale.saleDetailOf(row.id) || {}).lines || []; } catch { return []; }
  };
  // Rule 99 (loop t1 B-4) — the lines each payment day of the stay was frozen with (`receipt_line_splits`, written by the core when the money
  // is taken), read from the injected database; a core without the table, or a day without a row, reads none.
  const hasFrozenSplits = hasTable(database, 'receipt_line_splits');
  const frozenSplitsOf = (row) => {
    if (!hasFrozenSplits) return new Map();
    const parsed = (raw) => { try { const lines = JSON.parse(raw); return Array.isArray(lines) ? lines : null; } catch { return null; } };
    return new Map(database.prepare('SELECT paidDate, linesJson FROM read_receipt_line_splits WHERE reservationId = ?').all(Number(row.id))
      .map((split) => [split.paidDate, parsed(split.linesJson)]).filter(([, lines]) => lines));
  };
  const surchargeCol = hasReservationColumn('extraGuestComplementSurcharge')
    ? 'r.extraGuestComplementSurcharge'
    : '0 AS extraGuestComplementSurcharge';
  // specs/accounting/accounting-books-the-money-collected.md rules 16-17 — on a core older than these columns: « nothing stored ».
  const bookedEntryCols = [
    hasReservationColumn('complementPaidSplit') ? 'r.complementPaidSplit' : 'NULL AS complementPaidSplit',
    hasReservationColumn('removedLineContribs') ? 'r.removedLineContribs' : 'NULL AS removedLineContribs',
  ].join(', ');
  const arrivalAdjustmentCols = [
    hasReservationColumn('arrivalPaymentReduction') ? 'r.arrivalPaymentReduction' : 'NULL AS arrivalPaymentReduction',
    hasReservationColumn('arrivalPaymentTip') ? 'r.arrivalPaymentTip' : 'NULL AS arrivalPaymentTip',
  ].join(', ');
  const depositCashFilter = hasReservationColumn('depositPaidCash') ? 'AND COALESCE(r.depositPaidCash, 0) = 0' : '';
  const balanceCashFilter = hasReservationColumn('balancePaidCash') ? 'AND COALESCE(r.balancePaidCash, 0) = 0' : '';
  // A stay whose ONLY collection of the month is a « note en séjour » must still be selected — its
  // buckets may all be paid in another month, or not at all yet (specs/sas/mid-stay-notes.md §3.4).
  // Month prefix match on the serialised `paidDate`; `inMonth` below stays the authoritative filter.
  const hasNotesColumn = hasReservationColumn('midStaySettledNotes');
  const midStayNotesClause = hasNotesColumn ? 'OR (r.midStaySettledNotes LIKE ?)' : '';
  const midStayNotesParams = (from) => (hasNotesColumn ? [`%"paidDate":"${String(from).slice(0, 8)}%`] : []);
  // specs/payments/direct-installments.md — an installment is an encaissement of its own, at its paid date. A schema
  // without the table (a minimal test one) simply has none.
  const hasInstallments = hasTable(database, 'reservation_installments');
  const installmentClause = hasInstallments
    ? `OR EXISTS (SELECT 1 FROM read_reservation_installments i WHERE i.reservationId = r.id AND i.paid = 1 AND i.paidDate >= ? AND i.paidDate < ?)`
    : '';
  // specs/accounting/accounting-books-the-money-collected.md rule 14 — the split frozen when the installment was
  // collected. A schema without the column (older test fixtures) reads NULL: the live split.
  const paidSplitCol = hasInstallments && (() => {
    try { return database.prepare('PRAGMA table_info(reservation_installments)').all().some((c) => c.name === 'paidSplit'); }
    catch { return false; }
  })() ? 'paidSplit' : 'NULL AS paidSplit';
  const installmentCols = hasReservationColumn('installmentsPaidAmount')
    ? 'r.installmentsPaidAmount, r.installmentsUnpaidAmount, r.installmentsTarget'
    : '0 AS installmentsPaidAmount, 0 AS installmentsUnpaidAmount, 0 AS installmentsTarget';
  // Refunds live in their own tables, so the month filter is a plain range predicate (no LIKE scan
  // like the notes register needs). Bound to the same database so the test factory covers both.
  const refunds = createRefundsModel(database);
  // Cancellation compensations (specs/payments/cancellation-compensation.md §3.3): same lazy-statement
  // discipline as the refunds model, so a minimal test schema without the table stays buildable.
  const compensations = buildCompensationsModel(database);
  // Platform penalties (specs/accounting/reconciliation-assisted-matching.md rule 28), same lazy discipline.
  const penalties = buildPenaltiesModel(database);
  // specs/payments/mixed-method-payments.md rule 26 — a payment split over several methods is booked settlement by
  // settlement, at each one's date, for its share on the books. A schema without the table has none.
  const settlementsStore = buildSettlementsModel(database);
  const hasSettlements = hasTable(database, 'payment_settlements');
  const settlementClause = hasSettlements
    ? 'OR EXISTS (SELECT 1 FROM read_payment_settlements s WHERE s.reservationId = r.id AND s.paidDate >= ? AND s.paidDate < ?)'
    : '';
  // Tax collected at check-in (→ complement) only when WE charge the guest directly, i.e. a non-direct platform that
  // does NOT collect the tax from the guest (case 3 « owner » of specs/tourist-tax/per-platform-tourist-tax-three-way.md).
  // Mirrors the pricing engine's `isTouristTaxCollectedOnArrival` without recomputing a full quote.
  const taxContextOf = (row) => ({
    collectedOnArrival: String(row.platform || 'direct').toLowerCase() !== 'direct'
      && Number(row.touristTaxTotal || 0) > 0
      && !isPlatformCollectingTouristTax(database, row.propertyId, row.platform, row.touristTaxModeSnapshot),
  });

  // specs/payments/payment-schedule-and-cancellation.md rule 55 — what the stay's paid acompte or solde credited per
  // `${bucket}|${rate}` (TTC, HT, VAT), as its own entry books it: a cancellation's avoir mirrors it. A plan's money
  // was booked installment by installment: its acompte is read from none.
  const bookedSplitsOf = (reservationId, kind) => {
    const splits = new Map();
    const row = database.prepare(`
      SELECT r.*, c.firstName, c.lastName, p.name AS propertyName
        FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId
       WHERE r.id = ?`).get(Number(reservationId));
    const paid = kind === 'deposit'
      ? row && Number(row.depositPaid) && !Number(row.depositPaidCash || 0) && !Number(row.installmentsPaidAmount || 0)
      : row && Number(row.balancePaid) && !Number(row.balancePaidCash || 0);
    if (!paid) return splits;
    const salesRegime = vatRegimeModel.forRow(database, row);
    const context = { ...buildCommissionContext(settings.read(), database), vatRate: salesRegime.rate, salesRegime: salesRegime.regime };
    const whole = buildEntry(row, kind, buildPerLineData(database, row), context, taxContextOf(row));
    // specs/payments/mixed-method-payments.md rule 26 — a bucket paid with several methods booked only its share.
    const bookedShare = bookedShareOf(settlementsStore.listFor(row.id), kind, row);
    const scaled = whole && bookedShare !== 1 ? scaleEntry(whole, bookedShare, null) : whole;
    // The avoir mirrors what the receipt booked: the same sale-line cut on a stay the readers serve.
    const entry = scaled ? receiptCutOf(row, { saleLinesOf, frozenSplitsOf }, salesRegime)(scaled) : scaled;
    const splitFrom = readTtcSplitFrom(database);
    for (const bucket of (entry && entry.buckets) || []) {
      const { ht, vat } = bookedBucketSplit(entry, bucket, splitFrom);
      splits.set(`${bucket.name}|${Number(bucket.ratePercent || 0)}`, { ttc: round2(ht + vat), ht, vat });
    }
    return splits;
  };

  // Every encaissement paid in [from, nextMonth): of the month, or (`reservationId`) of one stay over any window — the
  // books a closing refund settles (specs/payments/mixed-method-payments.md rule 56).
  // A minimal test schema has no refund register: no tax was given back there.
  const hasRefundLines = hasTable(database, 'reservation_refund_lines');
  const encaissementsIn = (from, nextMonth, reservationId = null, monthFrom = from) => {
      const oneStay = reservationId != null;
      return saleEntries({ from, nextMonth }, {
        reservations: () => database.prepare(`
          SELECT r.id, r.propertyId, r.clientId, r.startDate, r.endDate,
                 r.checkInTime, r.checkOutTime,
                 r.adults, r.children, r.teens, r.babies,
                 r.platform, r.discountPercent, r.customPrice,
                 r.depositAmount, r.depositPaid, r.depositPaidDate,
                 r.balanceAmount, r.balancePaid, r.balancePaidDate,
                 r.complementAmount, r.complementPaid, r.complementPaidDate,
                 COALESCE(r.complementPaidCash, 0) AS complementPaidCash,
                 r.endOfStayComplementAmount, r.endOfStayComplementPaid, r.endOfStayComplementPaidDate,
                 COALESCE(r.endOfStayComplementPaidCash, 0) AS endOfStayComplementPaidCash,
                 ${stayCashCols},
                 ${paymentGroupCol},
                 ${arrivalAdjustmentCols},
                 ${midStayCols},
                 r.finalPrice, r.clientGrossAmount, r.platformCommissionAmount, r.acompteCommissionAmount,
                 r.totalPrice, r.touristTaxTotal,
                 r.touristTaxInComplement,
                 ${addedGuestsTaxCol}, ${taxModeCol}, ${surchargeCol}, ${platformGrossCol}, ${bookedEntryCols}, ${readsSaleLinesCol},
                 r.accommodationAcompteContribTtc, r.accommodationSoldeContribTtc,
                 r.touristTaxAcompteContribTtc, r.touristTaxSoldeContribTtc,
                 ${installmentCols},
                 c.firstName, c.lastName,
                 p.name AS propertyName
          FROM read_reservations r
          JOIN read_clients c ON r.clientId = c.id
          JOIN read_properties p ON r.propertyId = p.id
          -- specs/payments/payment-schedule-and-cancellation.md §3.6 rule 34 — a stay cancelled for non-payment
          -- keeps kind = 'cancelled', which drops it from every operational read at once. Accounting
          -- is the one deliberate exception: the acompte it collected was booked in a month that may
          -- already be at the accountant's, and that month must never change. The requalification is
          -- booked in the cancellation month instead (avoir + indemnité).
          WHERE r.kind IN ('reservation', 'cancelled')
            AND ${oneStay ? 'r.id = ?' : `(
              -- A stay collected in the caisse interne is excluded too (same rule as the complements).
              (r.depositPaid = 1 AND r.depositPaidDate >= ? AND r.depositPaidDate < ? ${depositCashFilter})
              OR
              (r.balancePaid = 1 AND r.balancePaidDate >= ? AND r.balancePaidDate < ? ${balanceCashFilter})
              OR
              -- Cash-flagged complements are excluded from accounting (paid « en liquide », off the books).
              (r.complementPaid = 1 AND r.complementPaidDate >= ? AND r.complementPaidDate < ? AND COALESCE(r.complementPaidCash, 0) = 0)
              OR
              (r.endOfStayComplementPaid = 1 AND r.endOfStayComplementPaidDate >= ? AND r.endOfStayComplementPaidDate < ? AND COALESCE(r.endOfStayComplementPaidCash, 0) = 0)
              ${installmentClause}
              ${midStayNotesClause}
              ${settlementClause}
            )`}
          ORDER BY COALESCE(r.depositPaidDate, r.balancePaidDate, r.complementPaidDate, r.endOfStayComplementPaidDate), r.id
        `).all(...(oneStay ? [Number(reservationId)]
          : [from, nextMonth, from, nextMonth, from, nextMonth, from, nextMonth, ...(hasInstallments ? [from, nextMonth] : []), ...midStayNotesParams(monthFrom), ...(hasSettlements ? [from, nextMonth] : [])]))
          // Rule 19 — the fall the next entry books is net of what a refund already gave back and of what a zero-money entry settled: one reading.
          .map((stay) => (hasRefundLines && refunds.touristTaxReading ? { ...stay, taxReading: refunds.touristTaxReading(stay.id) } : stay))
          // Round 4 tourist-tax-e3 — and counts, of the tax a paid solde captured, only the share of it the books hold (utils/touristTaxBooksHeld).
          .map((stay) => (Number(stay.balancePaid || 0) === 1 ? { ...stay, soldeBooksShare: soldeBooksShareOf(stay, settlementsStore.listFor(stay.id)) } : stay)),
        commissionContext: () => buildCommissionContext(settings.read(), database),
        tipAccount: () => settings.read().tipAccount,
        regimeOf: (row) => vatRegimeModel.forRow(database, row),
        perLineData: (row) => buildPerLineData(database, row),
        saleLinesOf,
        frozenSplitsOf,
        taxContextOf,
        settlementsOf: (id) => settlementsStore.listFor(id),
        installmentsOf: (id) => (hasInstallments
          ? database.prepare(`SELECT id, number, amountCents, paidDate, paid, ${paidSplitCol} FROM read_reservation_installments WHERE reservationId = ? ORDER BY number`).all(id)
          : []),
      });
  };

  // The TTC each revenue bucket of the paid solde was captured with (`computeBucketTtcsFromContribs`), keyed like the entry's buckets; null while nothing was captured.
  const frozenSoldeWeights = (reservationId, sample) => {
    const stay = database.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(reservationId));
    if (!stay || Number(stay.balancePaid || 0) !== 1) return null;
    const perLineData = buildPerLineData(database, stay);
    if (!perLineData || !perLineData.hasContribs) return null;
    const ttc = computeBucketTtcsFromContribs(stay, perLineData, 'balance', false);
    const out = new Map();
    for (const name of ['accommodation', 'options', 'resources']) {
      if (Number(ttc[name]) > 0) out.set(`${name}|${Number(sample.ratePercent) || 0}`, Number(ttc[name]));
    }
    return out;
  };

  // A settled tax fall as a journal entry. Its revenue is split the way the stay's own sales split theirs: the TTC of each revenue bucket (and rate) its sale
  // entries booked weighs the share, the cents of the largest remainder. A stay with no sale entry left books it on the accommodation at its regime's rate.
  const taxFallEntry = (row) => {
    const cents = Math.abs(Number(row.amountCents) || 0);
    if (cents === 0) return null;
    // The entry that collected the tax (the solde, else the complement of a tax collected on arrival) is frozen at its payment: what a later entry adds never re-cuts a fall already dated.
    const sales = encaissementsIn('0000-01-01', '9999-12-31', row.reservationId);
    const collecting = sales.find((sale) => sale.kind === 'balance' && Number(sale.taxTtc) > 0)
      || sales.find((sale) => sale.kind === 'complement' && Number(sale.taxTtc) > 0)
      || sales.find((sale) => Number(sale.taxTtc) > 0);
    const weights = new Map();
    for (const bucket of (collecting && collecting.buckets) || []) {
      const key = `${bucket.name}|${Number(bucket.ratePercent) || 0}`;
      weights.set(key, (weights.get(key) || 0) + Math.max(0, (Number(bucket.ht) || 0) + (Number(bucket.vat) || 0)) * (Number(collecting.fraction) || 1));
    }
    // Round 4 third pass (accounting-export-e1) — a solde re-cut after its payment (the statement typed after the payout, a line re-priced) weighs by the revenue split it
    // was PAID with, the contribs frozen at its payment: the dated fall never moves when the live entry does.
    const frozen = collecting && collecting.kind === 'balance' && collecting.buckets.length > 0 ? frozenSoldeWeights(row.reservationId, collecting.buckets[0]) : null;
    if (frozen && frozen.size > 0) { weights.clear(); frozen.forEach((w, key) => weights.set(key, w)); }
    if ([...weights.values()].reduce((sum, w) => sum + w, 0) <= 0) {
      weights.clear();
      const regime = vatRegimeModel.forRow(database, { id: row.reservationId });
      weights.set(`accommodation|${regime.regime === 'not_subject' ? 0 : Number(regime.rate) || 0}`, 1);
    }
    const total = [...weights.values()].reduce((sum, w) => sum + w, 0);
    const parts = [...weights.entries()].map(([key, w]) => ({ key, cents: Math.floor((cents * w) / total), rest: (cents * w) / total - Math.floor((cents * w) / total) }));
    let left = cents - parts.reduce((sum, p) => sum + p.cents, 0);
    [...parts].sort((a, b) => b.rest - a.rest).forEach((p) => { if (left > 0) { p.cents += 1; left -= 1; } });
    const buckets = parts.filter((p) => p.cents > 0).map((p) => {
      const [name, rate] = p.key.split('|');
      const ttc = p.cents / 100;
      const ht = bookedNetOfTtc(ttc, Number(rate));
      return { name, ratePercent: Number(rate), ht, vat: round2(ttc - ht) };
    });
    return {
      reservationId: row.reservationId,
      kind: 'taxFall',
      direction: 'taxFall',
      reversed: Number(row.amountCents) < 0,
      paidDate: row.entryDate,
      client: { firstName: row.firstName || '', lastName: row.lastName || '' },
      propertyName: row.propertyName || '',
      platform: row.platform || '',
      finalPrice: round2(row.finalPrice),
      encaissementTtc: cents / 100,
      encaissementNetTtc: cents / 100,
      commission: null,
      taxTtc: 0,
      fraction: 1,
      buckets,
    };
  };

  // One refund's avoir (specs/payments/reservation-refunds.md §3.4).
  const refundEntry = (row) => {
    // Rule 48 — the share a cancelled stay gives back from its indemnity debits the account the indemnity was credited
    // on, at its rate: read only when such a share exists, so a minimal test schema without settings never needs them.
    const indemnity = (row.lines || []).some((line) => line.bucket === 'indemnity') ? compensationSettings(settings.read()) : null;
    // specs/payments/payment-schedule-and-cancellation.md rule 55 — a requalification avoir netted of the stay's earlier refunds
    // mirrors their split: read only for such an avoir, so every other entry stays byte-identical.
    const adjusted = row.method === 'retained' && (row.lines || []).some(isAdjustedLine);
    const entry = buildRefundEntry(row, {
      indemnity: indemnity ? {
        account: indemnity.account,
        vatRatePercent: vatRegimeModel.forRow(database, { id: row.reservationId }).regime === 'not_subject' ? 0 : indemnity.vatRatePercent,
        priorTtc: refunds.indemnityGivenBefore(row),
      } : null,
      earlier: adjusted ? earlierRefundsOf(row).filter((other) => other.method !== 'retained') : null,
      solde: adjusted ? bookedSplitsOf(row.reservationId, 'balance') : null,
      deposit: row.method === 'retained' ? bookedSplitsOf(row.reservationId, 'deposit') : null,
    });
    // pricing-components rule 61 (owner 2026-11-15) — the avoir of a stay the sale-line readers serve is cut by `vatOf`.
    return entry && stayReadsSaleLines(row.reservationId) ? cutRefund(entry, { regime: vatRegimeModel.forRow(database, { id: row.reservationId }) }) : entry;
  };
  const stayReadsSaleLines = (reservationId) => {
    if (!hasReservationColumn('readsSaleLines')) return false;
    const stay = database.prepare('SELECT readsSaleLines FROM read_reservations WHERE id = ?').get(Number(reservationId));
    return Boolean(stay && Number(stay.readsSaleLines) === 1);
  };
  // The stay's refunds on the books before `row`, in the order they were made.
  const earlierRefundsOf = (row) => refunds.listByReservation(row.reservationId)
    .filter((other) => other.method !== 'internal'
      && (other.refundDate < row.refundDate || (other.refundDate === row.refundDate && other.id < row.id)));

  // specs/payments/mixed-method-payments.md rule 56 (verification R35 leftovers, R34b-3) — a stay paid with several methods books
  // each settlement's share entry by entry (`scaleEntry`), its refunds line by line from the register: the two round
  // their cents apart. The refund that gives back the last of its book money therefore debits what is left on each sale
  // account instead of its lines, so every 706 / 706010 / 709 / 4457 / 4671 account of the stay ends at exactly 0.
  // Rule 58 (verification R35b, finding 2) — a stay paid with one method rounds its cents apart too: its refunds close
  // the same way from the month after this version was installed, so a month already exported keeps its cents.
  const refundEntryReader = () => {
    const memo = new Map();
    const closingFrom = readStayClosingFrom(database);
    const closes = (row) => String(row.refundDate || '') >= closingFrom
      || (hasSettlements && settlementsStore.listFor(row.reservationId).length > 0);
    const stayEntries = new Map();
    const entriesOfStay = (reservationId) => {
      // A tax fall settled by a zero-money entry (rule 19) is part of the stay's books a closing refund closes.
      if (!stayEntries.has(reservationId)) {
        const falls = refunds.taxFallEntriesByMonth
          ? refunds.taxFallEntriesByMonth({ from: '0000-01-01', nextMonth: '9999-12-31', reservationId: Number(reservationId) }).map(taxFallEntry).filter(Boolean) : [];
        stayEntries.set(reservationId, [...encaissementsIn('0000-01-01', '9999-12-31', reservationId), ...falls]);
      }
      return stayEntries.get(reservationId);
    };
    const entryOf = (row) => {
      if (!memo.has(row.id)) {
        const entry = refundEntry(row);
        memo.set(row.id, entry && closes(row) ? closeStayBooks(entry, row) : entry);
      }
      return memo.get(row.id);
    };
    const closeStayBooks = (entry, row) => closeBooksOf(entry, row, { entriesOfStay, earlierRefundsOf, entryOf, addSaleLegs });
    return entryOf;
  };

  return {
    // The database the journal reads the bank credits from (specs/accounting/journal-on-bank-credit-day.md): this model's, never the process default.
    bankDatabase: () => database,
    // The instant each month was first downloaded: the journal never moves an entry out of the month it was exported in (journal-on-bank-credit-day rule 13).
    exportedMonths: () => readCsvExports(database),

    // List every encaissement (deposit + balance) whose paid date falls in [`YYYY-MM-01`, end of month].
    // Returns enriched entries already carrying the per-bucket HT/VAT and the platform info.
    encaissementsByMonth({ month, year, windowFrom }) {
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      const monthFrom = `${yyyy}-${mm}-01`;
      const from = windowFrom || monthFrom;
      // SQLite quirk: 'YYYY-MM-DD' compares lexicographically; build an exclusive upper bound.
      const nextMonth = Number(mm) === 12 ? `${Number(yyyy) + 1}-01-01` : `${yyyy}-${String(Number(mm) + 1).padStart(2, '0')}-01`;
      return encaissementsIn(from, nextMonth, null, monthFrom);
    },

    // Remboursements of the month (specs/payments/reservation-refunds.md §3.4): one REVERSED entry per
    // non-`internal` refund whose `refundDate` falls in the month. Same entry shape as an
    // encaissement — `direction: 'refund'` is what flips the debit/credit sides at export time.
    refundsByMonth({ month, year }) {
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      const from = `${yyyy}-${mm}-01`;
      const nextMonth = Number(mm) === 12 ? `${Number(yyyy) + 1}-01-01` : `${yyyy}-${String(Number(mm) + 1).padStart(2, '0')}-01`;
      const entryOf = refundEntryReader();
      return refunds.listByMonth({ from, nextMonth }).map(entryOf).filter(Boolean);
    },

    // Pénalités plateforme du mois (specs/accounting/reconciliation-assisted-matching.md rule 28): one entry per
    // penalty, dated on the penalty's own date — never folded into the balance entry of the stay.
    platformPenaltiesByMonth({ month, year }) {
      // A minimal test schema has no penalties table: nothing to report there.
      if (!hasTable(database, 'reservation_platform_penalties')) return [];
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      const from = `${yyyy}-${mm}-01`;
      const before = Number(mm) === 12 ? `${Number(yyyy) + 1}-01-01` : `${yyyy}-${String(Number(mm) + 1).padStart(2, '0')}-01`;
      const account = String(settings.read().platformPenaltyAccount || PLATFORM_PENALTY_ACCOUNT);
      const stayOf = database.prepare(`
        SELECT r.id, r.platform, r.finalPrice, c.firstName, c.lastName, p.name AS propertyName
        FROM read_reservations r JOIN read_clients c ON c.id = r.clientId JOIN read_properties p ON p.id = r.propertyId WHERE r.id = ?`);
      return penalties.listByDate({ from, before })
        .map((penalty) => buildPenaltyEntry(penalty, stayOf.get(penalty.reservationId), account))
        .filter(Boolean);
    },

    // Accounting-books-the-money-collected rule 19 (D-L2-12) — the zero-money entries of the month: a tax collected that fell with no later collection,
    // settled the day of the change (debit 46710000, credit the stay's revenue), dated and stored once so a month already exported never moves.
    taxFallsByMonth({ month, year }) {
      if (!refunds.taxFallEntriesByMonth) return [];
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      const from = `${yyyy}-${mm}-01`;
      const nextMonth = Number(mm) === 12 ? `${Number(yyyy) + 1}-01-01` : `${yyyy}-${String(Number(mm) + 1).padStart(2, '0')}-01`;
      return refunds.taxFallEntriesByMonth({ from, nextMonth }).map(taxFallEntry).filter(Boolean);
    },

    // Indemnités d'annulation encaissées dans le mois (specs/payments/cancellation-compensation.md §3.3
    // rule 15): one entry per compensation whose `receivedDate` falls in the month. A `pending`
    // compensation is NOT accounting — no money moved yet, so it never reaches this list.
    // The account + VAT rate are read once here so `accountingExport` stays pure.
    compensationsByMonth({ month, year }) {
      // A minimal test schema (several accounting suites build one by hand) has no compensations
      // table; an export run there simply has no indemnity to report.
      if (!hasTable(database, 'cancellation_compensations')) return [];
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      const from = `${yyyy}-${mm}-01`;
      const nextMonth = Number(mm) === 12 ? `${Number(yyyy) + 1}-01-01` : `${yyyy}-${String(Number(mm) + 1).padStart(2, '0')}-01`;
      // Read from the INJECTED database, not the module-level settings model: an export run built
      // on a test/replica DB must use that DB's chart of accounts, never production's.
      const { account, vatRatePercent } = compensationSettings(settings.read());
      // An indemnity for a stay sold « Sans TVA » carries no VAT, whatever rate the plan names.
      const rateOf = (row) => (row.reservationId
        && vatRegimeModel.forRow(database, { id: row.reservationId }).regime === 'not_subject' ? 0 : vatRatePercent);
      return compensations.listReceivedByMonth({ from, nextMonth })
        .map((row) => buildCompensationEntry(row, { account, vatRatePercent: rateOf(row) }))
        .filter(Boolean);
    },

    // specs/resources/resource-booking-pricing-and-invoicing.md rules 21-22 — the sales a plugin made outside any stay (the
    // nordic bath of a walk-in guest), on their payment day, for their part on the books: the caisse interne stays
    // off, exactly as a fiche's settlement (mixed-method-payments D2).
    standaloneSalesByMonth({ month, year, windowFrom }) {
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      const last = new Date(Date.UTC(Number(yyyy), Number(mm), 0)).getUTCDate();
      // Outside-visit rule 50 — a kept link surplus lands on the plan's tip account, named like a stay's tip.
      const tipAccount = String(settings.read().tipAccount || accountPlan.TIP_ACCOUNT);
      return sdk.coreModule('standaloneSales').list({ from: windowFrom || `${yyyy}-${mm}-01`, to: `${yyyy}-${mm}-${String(last).padStart(2, '0')}` })
        .filter((sale) => sale.booksCents > 0)
        .map(buildStandaloneEntry)
        .map((entry) => (entry.standaloneRole === 'tip' ? { ...entry, tipAccount, accountLabels: { [tipAccount]: 'Pourboire' } } : entry));
    },

    // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 28-31 — what a live plugin books of Mollie in the month:
    // its entries (a paid link, a reconciled credit, a settlement's costs), the credits it could not attach, and the
    // balance of the clearing account at month end.
    mollieByMonth({ month, year }) {
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      const last = new Date(Date.UTC(Number(yyyy), Number(mm), 0)).getUTCDate();
      return sdk.coreModule('journalEntries').list({ from: `${yyyy}-${mm}-01`, to: `${yyyy}-${mm}-${String(last).padStart(2, '0')}` });
    },
  };
}

function hasTable(database, name) {
  try {
    return database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) != null;
  } catch {
    return false;
  }
}

// The compensation half of the export's settings (75880000 / 0 % unless the operator changed them).
function compensationSettings(accountSettings) {
  return {
    account: accountSettings.cancellationCompensationAccount,
    vatRatePercent: Number(accountSettings.vatRateCancellationCompensation) || 0,
  };
}

// One-shot snapshot of the per-platform commission config + the global default account. Computed once
// per export-run and threaded into every `buildEntry` call so we don't re-query the DB for every line;
// the sales VAT rate joins it per reservation (`withSalesVat`), each stay carrying its own regime.
function buildCommissionContext(accountSettings, database = null) {
  const defaultAccount = accountSettings.defaultCommissionAccountNumber || DEFAULT_COMMISSION_ACCOUNT;
  const vatRateCommission = Number(accountSettings.vatRateCommission);
  // Index platforms by lowercased name for case-insensitive matching (`Airbnb` vs `airbnb`).
  const platformsModel = sdk.coreModule('platformsModel');
  const platforms = (platformsModel.listAll ? platformsModel.listAll() : []) || [];
  const byName = new Map();
  for (const p of platforms) byName.set(String(p.name || '').toLowerCase(), p);
  // Rule 15 — `reverseChargeLines = '0'` leaves the two self-assessment lines of an EU commission out of the export.
  // Rule 30 of platform-host-statement-and-commission-vat — the periods each platform's regime and account, and the VAT rate, were chosen under.
  const stored = database ? commissionPeriods.read(database) : { platforms: {}, defaults: [] };
  const platformPeriods = new Map();
  for (const p of platforms) {
    const list = stored.platforms[p.id];
    if (Array.isArray(list) && list.length) platformPeriods.set(String(p.name || '').toLowerCase(), list);
  }
  return {
    platformPeriods, defaultPeriods: stored.defaults,
    defaultAccount, vatRateCommission, platformByName: byName, reverseChargeLines: String(accountSettings.reverseChargeLines) !== '0',
  };
}

module.exports = {
  buildStandaloneEntry,
  create: createAccountingModel,
  __test: { buildEntry, buildEndOfStayEntry, splitByDestination, buildInstallmentEntry, buildRefundEntry },
};
