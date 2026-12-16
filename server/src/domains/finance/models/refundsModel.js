/**
 * Refunds model — sole DB access for `reservation_refunds` + `reservation_refund_lines`
 * (specs/payments/reservation-refunds.md §5).
 *
 * A refund never touches the reservation row: it is an independent, dated « avoir » that downstream
 * readers subtract (financeModel) or mirror as a reversed journal entry (accountingModel). Header and
 * lines are always written in one transaction so a refund can never exist half-persisted.
 *
 * Factory `createModel(db)` (+ a default bound to the production DB), mirroring the other models
 * — named `createModel` because `create` is the insert method here.
 */

const db = require('../../../database');
const {
  totals: registerTotals, scopeSql: refundScopeSql, stayRefundLinesSumSql, isRetainedDeposit,
} = require('../../pricing/utils/refunds');
const { syncStay: syncAllocations, lineRefsByKey } = require('../../payments/utils/paymentAllocationsSync');

const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { isResourceKey } = require('../../pricing/utils/pricing/lineKeys');
const { hasColumn, hasFallTable, readingOf } = require('../../pricing/utils/touristTaxFall');
const { absorbedOnRefund, settleTaxFall } = require('../../pricing/utils/touristTaxFallBooking');

// S3 — what a line is and which revenue bucket it lands on (the same reading the migration backfills).
function refundLineColumns(line) {
  const key = line.lineKey || null;
  if (line.bucket === 'indemnity') {
    const revenueBucket = key === 'accommodation' ? 'accommodation' : key === 'touristTax' ? 'touristTax'
      : key === null ? null : isResourceKey(key) ? 'resources' : 'options';
    return { source: 'indemnity', revenueBucket };
  }
  return { source: key === 'commission' ? 'commission' : 'sale', revenueBucket: line.bucket };
}

function createRefundsModel(database) {
  // Statements are prepared LAZILY (memoized on first use): several accounting/finance unit tests
  // build a minimal schema without the refund tables, and merely constructing the model there must
  // not throw — only actually asking it for refunds may.
  const cache = new Map();
  const prep = (sql) => {
    if (!cache.has(sql)) cache.set(sql, database.prepare(sql));
    return cache.get(sql);
  };
  const selectHeaders = () => prep(`
    SELECT id, reservationId, refundDate, method, totalTtc, reason, createdAt, afterCancellation
    FROM reservation_refunds
    WHERE reservationId = ?
    ORDER BY refundDate DESC, id DESC
  `);
  const selectLines = () => prep(`
    SELECT id, refundId, lineKey, label, bucket, quantity, unitPrice, amountTtc, vatRate
    FROM reservation_refund_lines
    WHERE refundId = ?
    ORDER BY id
  `);
  // The columns of the refund tables PR B added (rule 72): a minimal test schema predates them.
  let wide = null;
  const hasWideSchema = () => {
    if (wide == null) {
      const header = new Set(database.prepare('PRAGMA table_info(reservation_refunds)').all().map((c) => c.name));
      wide = header.has('kind') && header.has('origin') && header.has('amountCents') && header.has('providerRefundRef');
    }
    return wide;
  };
  const insertHeader = () => (hasWideSchema() ? prep(`
    INSERT INTO reservation_refunds (reservationId, refundDate, method, totalTtc, reason, afterCancellation, kind, origin, amountCents, providerRefundRef)
    VALUES (@reservationId, @refundDate, @method, @totalTtc, @reason,
            (SELECT CASE WHEN kind = 'cancelled' THEN 1 ELSE 0 END FROM read_reservations WHERE id = @reservationId),
            @kind, @origin, @amountCents, @providerRefundRef)
  `) : prep(`
    INSERT INTO reservation_refunds (reservationId, refundDate, method, totalTtc, reason, afterCancellation)
    VALUES (@reservationId, @refundDate, @method, @totalTtc, @reason,
            (SELECT CASE WHEN kind = 'cancelled' THEN 1 ELSE 0 END FROM read_reservations WHERE id = @reservationId))
  `));
  const insertLine = () => (hasWideSchema() ? prep(`
    INSERT INTO reservation_refund_lines (refundId, lineKey, label, bucket, quantity, unitPrice, amountTtc, vatRate, amountCents, source, revenueBucket, lineRef)
    VALUES (@refundId, @lineKey, @label, @bucket, @quantity, @unitPrice, @amountTtc, @vatRate, @amountCents, @source, @revenueBucket, @lineRef)
  `) : prep(`
    INSERT INTO reservation_refund_lines (refundId, lineKey, label, bucket, quantity, unitPrice, amountTtc, vatRate)
    VALUES (@refundId, @lineKey, @label, @bucket, @quantity, @unitPrice, @amountTtc, @vatRate)
  `));

  let createTx = null;
  function insertRefund(reservationId, refund) {
    const requalification = isRetainedDeposit(refund.method);
    const wideHeader = hasWideSchema() ? {
      kind: requalification ? 'requalification' : 'refund',
      origin: refund.origin || (requalification ? 'cancellation' : 'operator'),
      amountCents: Math.round(round2(refund.totalTtc) * 100),
      providerRefundRef: refund.providerRefundRef || null,
    } : {};
    const info = insertHeader().run({
      reservationId,
      refundDate: refund.refundDate,
      method: refund.method,
      totalTtc: round2(refund.totalTtc),
      reason: refund.reason || '',
      ...wideHeader,
    });
    const refundId = Number(info.lastInsertRowid);
    const refs = hasWideSchema() ? lineRefsByKey(database, reservationId) : null;
    for (const line of refund.lines) {
      const wideLine = refs ? {
        amountCents: Math.round(round2(line.amountTtc) * 100),
        ...refundLineColumns(line),
        lineRef: (line.lineKey && refs.get(line.lineKey)) || null,
      } : {};
      // Rule 19 — a « Taxe de séjour » line first gives back what the stay's entries hold above the tax it declares: only the rest frees nights.
      const absorbedCents = line.lineKey === 'touristTax' && line.bucket === 'touristTax' && !isRetainedDeposit(refund.method)
        ? absorbedOnRefund(database, reservationId, Math.round(round2(line.amountTtc) * 100)) : 0;
      const lineInfo = insertLine().run({
        refundId,
        lineKey: line.lineKey || null,
        label: line.label,
        bucket: line.bucket,
        quantity: line.quantity == null ? null : Number(line.quantity),
        unitPrice: line.unitPrice == null ? null : round2(line.unitPrice),
        amountTtc: round2(line.amountTtc),
        vatRate: Number(line.vatRate || 0),
        ...wideLine,
      });
      if (absorbedCents > 0 && hasColumn(database, 'reservation_refund_lines', 'taxAbsorbedCents')) {
        database.prepare('UPDATE reservation_refund_lines SET taxAbsorbedCents = ? WHERE id = ?').run(absorbedCents, Number(lineInfo.lastInsertRowid));
      }
    }
    // Rule 74 — the refund is a negative allocation, written with it.
    syncAllocations(database, reservationId);
    // Rule 19 (D-L2-12) — what the refund gave back may leave the stay's tax account above the tax declared, or undo a fall already settled.
    settleTaxFall(database, reservationId);
    return refundId;
  }

  const model = {
    // Full register of one reservation, newest refund first, lines attached.
    listByReservation(reservationId) {
      return selectHeaders().all(reservationId).map((header) => ({
        ...header,
        lines: selectLines().all(header.id),
      }));
    },

    getById(refundId) {
      const header = prep(`
        SELECT id, reservationId, refundDate, method, totalTtc, reason, createdAt, afterCancellation
        FROM reservation_refunds WHERE id = ?
      `).get(refundId);
      if (!header) return null;
      return { ...header, lines: selectLines().all(header.id) };
    },

    // Header + lines in one transaction. `refund` is the normalized shape returned by
    // `utils/refunds.validateRefundPayload` — this layer trusts it and only persists. The
    // transaction, like the statements above, is built on first use.
    create(reservationId, refund) {
      if (!createTx) createTx = database.transaction(insertRefund);
      return createTx.immediate(reservationId, refund);
    },

    // Returns false when the refund doesn't exist or belongs to another reservation (the controller
    // turns that into a 404). Lines cascade.
    remove(reservationId, refundId) {
      const info = prep('DELETE FROM reservation_refunds WHERE id = ? AND reservationId = ?')
        .run(refundId, reservationId);
      if (info.changes > 0) {
        syncAllocations(database, reservationId);
        // Rule 19 — a refund taken back changes what the stay's tax account holds.
        settleTaxFall(database, reservationId);
      }
      return info.changes > 0;
    },

    // `{ book, withCash }` — book money (virement + espèces) vs everything including the caisse
    // interne. The two readings mirror what `complementPaidCash` does at each aggregate
    // (specs/payments/reservation-refunds.md §3.3 rule 19). A `retained` avoir counts in NEITHER: it reverses
    // revenue in the journal but no money went back to the guest — we kept the acompte
    // (specs/payments/payment-schedule-and-cancellation.md §3.6).
    totalsByReservation(reservationId) {
      const rows = prep('SELECT method, totalTtc FROM reservation_refunds WHERE reservationId = ?')
        .all(reservationId);
      const given = registerTotals(rows, { scope: 'given' });
      return { book: given.bookCents / 100, withCash: given.withCashCents / 100 };
    },

    // What was given back through FREE lines of a refund opened on the trop-perçu (origin `overpayment`, owner O-6): the only
    // refunds that lower it. A gesture, a sold line's refund and a retained avoir lower nothing (rule 76).
    overpaymentRefundedTtc(reservationId) {
      const wide = hasWideSchema();
      const row = prep(stayRefundLinesSumSql(`l.lineKey IS NULL AND ${refundScopeSql('given', 'withCash', 'r.method')} ${wide ? "AND r.origin = 'overpayment'" : ''}`)).get(reservationId);
      return round2(row.total);
    },

    // Book-money refund totals for a set of reservations, `{ reservationId → { book, withCash } }`.
    // Used by financeModel to net a whole period in one query instead of N.
    totalsByReservationIds(ids) {
      const list = (ids || []).map(Number).filter(Number.isFinite);
      const totals = {};
      if (list.length === 0) return totals;
      const placeholders = list.map(() => '?').join(',');
      const rows = prep(`
        SELECT reservationId, method, totalTtc FROM reservation_refunds
        WHERE reservationId IN (${placeholders})
      `).all(...list);
      const byStay = new Map();
      for (const row of rows) {
        if (!byStay.has(row.reservationId)) byStay.set(row.reservationId, []);
        byStay.get(row.reservationId).push(row);
      }
      for (const [stayId, refunds] of byStay) {
        const given = registerTotals(refunds, { scope: 'given' });
        if (refunds.some((r) => r.method !== 'retained')) totals[stayId] = { book: given.bookCents / 100, withCash: given.withCashCents / 100 };
      }
      return totals;
    },

    // TTC a cancelled stay gave back from its indemnity BEFORE `refund` (by date, then id) — the export splits each
    // indemnity share cumulatively, so the shares' HT add up to the compensation's HT to the cent
    // (specs/payments/reservation-refunds.md rule 48).
    indemnityGivenBefore({ reservationId, refundDate, id }) {
      const row = prep(stayRefundLinesSumSql(`l.bucket = 'indemnity' AND ${refundScopeSql('journal', 'book', 'r.method')}
          AND (r.refundDate < ? OR (r.refundDate = ? AND r.id < ?))`)).get(reservationId, refundDate, refundDate, id);
      return round2(row.total);
    },

    // Rule 78 — the refunds the stay's (last) requalification avoir netted, written once at the cancellation; null without an avoir.
    nettedRefundIds(reservationId) {
      const avoir = prep("SELECT MAX(id) AS id FROM reservation_refunds WHERE reservationId = ? AND method = 'retained'").get(reservationId);
      if (!avoir || avoir.id == null) return null;
      return new Set(prep('SELECT refundId FROM read_refund_nettings WHERE avoirId = ?').all(avoir.id).map((r) => Number(r.refundId)));
    },

    // TTC of tourist tax every refund of a stay gave back on the books (accounting-books-the-money-collected rule 19: a tax fall already refunded is not booked again).
    touristTaxGivenBack(reservationId) {
      const row = prep(stayRefundLinesSumSql(`l.bucket = 'touristTax' AND ${refundScopeSql('journal', 'book', 'r.method')}`)).get(reservationId);
      return round2(row.total);
    },

    // The tax of a stay as the books and the declaration read it after its refunds and its settled falls (utils/touristTaxFall: ONE definition), in euros:
    // `declaredTtc` the tax it declares, `refundedTtc` what the refunds gave back on the books, `fallBookedTtc` what zero-money entries settled.
    touristTaxReading(reservationId) {
      const reading = readingOf(database, reservationId);
      if (!reading) return null;
      return {
        declaredTtc: reading.declaredCents / 100, refundedTtc: reading.refundedBookCents / 100, fallBookedTtc: reading.fallBookedCents / 100, riseSettledTtc: reading.riseSettledCents / 100,
      };
    },

    // The zero-money entries of [from, nextMonth) (utils/touristTaxFallBooking), each with the stay they settle.
    taxFallEntriesByMonth({ from, nextMonth, reservationId = null }) {
      if (!hasFallTable(database)) return [];
      return prep(`
        SELECT e.id, e.reservationId, e.entryDate, e.amountCents, r.platform, r.finalPrice, c.firstName, c.lastName, p.name AS propertyName
          FROM read_tourist_tax_fall_entries e
          JOIN read_reservations r ON r.id = e.reservationId
          JOIN read_clients c ON c.id = r.clientId
          JOIN read_properties p ON p.id = r.propertyId
         WHERE e.entryDate >= ? AND e.entryDate < ? AND (? IS NULL OR e.reservationId = ?)
         ORDER BY e.entryDate, e.id`).all(from, nextMonth, reservationId, reservationId);
    },

    // TTC every refund of a stay took from its cancellation indemnity (rule 48).
    indemnityGivenBack(reservationId) {
      const row = prep(stayRefundLinesSumSql(`l.bucket = 'indemnity' AND ${refundScopeSql('journal', 'book', 'r.method')}`)).get(reservationId);
      return round2(row.total);
    },

    // Book-money refunds whose date falls in [from, nextMonth) — the accounting export's source.
    // Caisse-interne refunds are excluded here, exactly like the cash complements are excluded from
    // `encaissementsByMonth` (specs/payments/reservation-refunds.md §3.4 rule 26).
    listByMonth({ from, nextMonth }) {
      const headers = prep(`
        SELECT rf.id, rf.reservationId, rf.refundDate, rf.method, rf.totalTtc, rf.reason,
               r.platform, r.finalPrice,
               c.firstName, c.lastName,
               p.name AS propertyName
        FROM reservation_refunds rf
        JOIN read_reservations r ON rf.reservationId = r.id
        JOIN read_clients c ON r.clientId = c.id
        JOIN read_properties p ON r.propertyId = p.id
        WHERE ${refundScopeSql('journal', 'book', 'rf.method')}
          -- specs/payments/payment-schedule-and-cancellation.md §3.6 rule 34 — a cancelled stay keeps its
          -- booked money visible: its requalification avoir is precisely an entry of the cancellation
          -- month, so accounting reads both kinds while every operational query keeps its filter.
          AND r.kind IN ('reservation', 'cancelled')
          AND rf.refundDate >= ? AND rf.refundDate < ?
        ORDER BY rf.refundDate, rf.id
      `).all(from, nextMonth);
      return headers.map((header) => ({ ...header, lines: selectLines().all(header.id) }));
    },
  };

  return model;
}

const defaultModel = createRefundsModel(db);
// `create` is already the insert method here, so the test factory is exposed as `createModel`.
defaultModel.createModel = createRefundsModel;

module.exports = defaultModel;
