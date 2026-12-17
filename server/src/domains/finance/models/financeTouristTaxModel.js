/**
 * Finance — tourist tax: the monthly extraction, the per-stay rows of the declaration (added guests, refunds,
 * the declared snapshot) and the « déclarée » tick. Built by `financeModel.js` on the shared model context.
 */

const financeWrites = require('../../reservations/models/financeWritesModel');
const { addDays } = require('../../../shared/dateDays');
const { isTouristTaxDeclarable, isTouristTaxFrozen, weRemitSql } = require('../../pricing/utils/touristTaxFreeze');
const { quoteStoredReservation } = require('../../reservations/utils/storedReservationQuote');
const { round2 } = require('../../pricing/utils/paymentStatus');
const { getMonthBounds } = require('../utils/financeCalcs');
const { netFirst } = require('../../pricing/utils/pricing/vat');
const { personNights, unitFromTotal } = require('../../pricing/utils/pricing/touristTax');
const { touristTaxSplitOf, markSplitDeclared } = require('../../reservations/utils/staySeams');
const { splitChangeOf } = require('../../pricing/utils/touristTaxReport');
const { touristTaxModeOf, modeRowOfSnapshot } = require('../../catalogue/utils/platformTaxMode');
const { freedReading, wholeNightsFreed, nightsOf } = require('../../pricing/utils/touristTaxFall');
const { TAX_FACTS_CHUNK } = require('./financeReadHelpers');

function buildFinanceTouristTax(ctx) {
  const { TAX_ON_ARRIVAL, hasRefundTables, database } = ctx;
  // D-L2-9 — the snapshot of the mode a stay was collected under comes first on a database that has the column.
  const WE_REMIT = weRemitSql(database);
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
      database.prepare('SELECT 1 FROM read_reservation_installments LIMIT 1').get();
      return '(EXISTS (SELECT 1 FROM read_reservation_installments i WHERE i.reservationId = r.id))';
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
      return Boolean(database.prepare(`SELECT NOT ${WE_REMIT} AS theirs FROM read_reservations r WHERE r.id = ?`).get(id).theirs);
    } catch { return false; }
  };
  // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 10 — the same « frozen at 0 € » reading as the extraction (D-HC10).
  const frozenAtZeroStay = (stored) => {
    if (!isTouristTaxFrozen(database, stored)) return false;
    const quote = quoteStoredReservation(database, stored) || {};
    return round2(Number(quote.touristTaxTotal || 0)) === 0;
  };
  const planOfStay = HAS_PLAN_SQL === '(0)' ? null : database.prepare('SELECT 1 FROM read_reservation_installments WHERE reservationId = ? LIMIT 1');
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

  return {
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
      const reservations = ctx.model.getTouristTaxRows({ start: bounds.start, endExclusive: bounds.endExclusive }).map(({ stayAmount, ...rest }) => rest);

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
              FROM read_reservation_nights rn
              WHERE rn.reservationId = r.id
            ),
            0
          ) as nightlyBreakdownCount,
          COALESCE(
            (
            SELECT ROUND(SUM(rn.price), 2)
            FROM read_reservation_nights rn
            WHERE rn.reservationId = r.id
            ),
            COALESCE(r.totalPrice, 0),
            0
          ) as accommodationRawAmount,
          COALESCE((SELECT SUM(ro.totalPrice) FROM read_reservation_options ro WHERE ro.reservationId = r.id), 0) as optionsTotal,
          COALESCE((SELECT SUM(rr.totalPrice) FROM read_reservation_resources rr WHERE rr.reservationId = r.id), 0) as resourcesTotal,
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
        FROM read_reservations r
        JOIN read_properties p ON p.id = r.propertyId
        JOIN read_clients c ON c.id = r.clientId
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
        database.prepare(`SELECT * FROM read_reservations WHERE id IN (${chunk.map(() => '?').join(', ')})`)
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
      const stored = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'reservation'").get(id);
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
        financeWrites.setAddedGuestsDeclared(database, declared, id);
        // Rule 26 — what this tick told of the change since the stay's own tick: a later change is the rest.
        const snap = declaredRowOf(stored);
        if (snap && !(Number(stored.touristTaxAddedGuestsAmount || 0) > 0)) {
          const diff = changeDiff();
          const told = declared ? (diff >= 0 ? { told: Math.max(Number(snap.told || 0), diff) } : { toldFall: Math.min(Number(snap.toldFall || 0), diff) }) : { told: 0, toldFall: 0 };
          financeWrites.setDeclaredRow(database, JSON.stringify({ ...snap, ...told }), id);
        }
        const row = database.prepare('SELECT touristTaxAddedGuestsDeclaredAt AS at FROM read_reservations WHERE id = ?').get(id);
        return { ok: true, data: { declaredAt: row.at || null } };
      }
      if (declared) {
        if (!stored.touristTaxDeclaredAt && !isTouristTaxDeclarable(database, stored)) return notDeclarable;
        // Rules 20, 25 — what this tick told the commune, once: a tick repeated from a stale tab changes nothing.
        financeWrites.stampDeclaredAt(database, id);
        if (hasDeclaredRowColumn && !stored.touristTaxDeclaredAt) {
          // Rule 26 — the row this tick tells the commune, kept: the stay's tax may move afterwards, the declared part never does.
          const main = ctx.model.getTouristTaxRows({ start: '0000-01-01', endExclusive: '9999-12-31', onlyReservationId: id }).find((r) => !r.addedGuestsRow);
          if (main) {
            const { adults, children, nightsCount, adultNights, taxRate, taxAmount, accommodationAmount, includedServicesDeduction,
              nightPricePerOccupantHt, refundedTaxNights, refundedTaxAmount, stayAmount } = main;
            const gross = round2(Number(quoteStoredReservation(database, stored).touristTaxTotal || 0));
            financeWrites.setDeclaredRow(database, JSON.stringify({
              gross, told: 0,
              row: { adults, children, nightsCount, adultNights, taxRate, taxAmount, accommodationAmount, includedServicesDeduction, nightPricePerOccupantHt, refundedTaxNights, refundedTaxAmount, stayAmount },
            }), id);
          }
        }
        if (hasAddedGuestsTax && !stored.touristTaxDeclaredAt) {
          const heldAddition = Number(stored.complementPaid || 0) ? round2(Number(stored.touristTaxAddedGuestsAmount || 0)) : 0;
          financeWrites.setDeclaredWithAddedAmount(database, heldAddition, id);
        }
      } else {
        financeWrites.clearDeclaredAt(database, id);
        if (hasDeclaredRowColumn) financeWrites.clearDeclaredRow(database, id);
        if (hasAddedGuestsTax) {
          financeWrites.clearDeclaredWithAddedAmount(database, id);
        }
      }
      const declaredAt = database.prepare('SELECT touristTaxDeclaredAt FROM read_reservations WHERE id = ?').get(id).touristTaxDeclaredAt || null;
      return { ok: true, data: { declaredAt } };
    },
  };
}

module.exports = { buildFinanceTouristTax };
