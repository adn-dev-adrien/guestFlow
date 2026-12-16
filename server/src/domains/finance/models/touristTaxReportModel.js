// specs/tourist-tax/tourist-tax-report-v2.md — the tourist-tax report over any period. It owns WHICH window, logement and
// declaration status are read; the declaration rows themselves come from financeModel.getTouristTaxRows, the very
// rows of the monthly extraction, so a stay's amount is computed once (rule 1). The stays a platform remits itself
// are read here, from the platform's mode (rule 6), and priced as their fiche shows them.

const db = require('../../../database');
const financeModel = require('./financeModel');
const { touristTaxFigureOfStoredReservation, quoteStoredReservation } = require('../../reservations/utils/storedReservationQuote');
const { netFirst } = require('../../pricing/utils/pricing/vat');
const { platformDisplayName } = require('../../../shared/attributionChannel');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { resolveTaxPeriod, periodChoices } = require('../utils/touristTaxPeriod');
const { touristTaxSplitOf } = require('../../reservations/utils/staySeams');
const {
  buildTouristTaxReport, ourStayRow, platformStayRow, splitRows, splitChangeOf, splitComplementRow, DECLARATION_FILTERS,
} = require('../../pricing/utils/touristTaxReport');
const { isTouristTaxDeclarable } = require('../../pricing/utils/touristTaxFreeze');
const { addDays } = require('../../../shared/dateDays');

const { taxOnArrivalSql, weRemitSql, todayIso, nightsBetween } = financeModel.helpers;

const MESSAGES = {
  unknownProperty: 'Logement inconnu.',
  badDeclaration: 'Statut de déclaration inconnu.',
};

// The platform's mode « it collects the tax from the guest » (collectsTouristTax = 1), reached by the label a manual
// stay stores or the iCal key bridged to it, as TAX_ON_ARRIVAL_SQL does for the other mode.
const PLATFORM_COLLECTS_SQL = `(
  lower(COALESCE(NULLIF(TRIM(r.platform), ''), 'direct')) <> 'direct'
  AND (
    EXISTS (SELECT 1 FROM platforms pl WHERE lower(pl.name) = lower(r.platform) AND pl.collectsTouristTax = 1)
    OR EXISTS (
      SELECT 1 FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
      WHERE (lower(s.platformKey) = lower(r.platform) OR lower(s.platformLabel) = lower(r.platform))
        AND pl.collectsTouristTax = 1
    )
  )
)`;

const { roundMoney: round2 } = require('../../../shared/money');
const { PROPERTY_ORDER_SQL } = require('../../catalogue/utils/propertyOrder');

// specs/tourist-tax/tourist-tax-declaration-due-alert.md rule 2 — an older month never raises the reminder.
const DECLARATION_MONTHS_READ = 6;
// Rule 4 — a declaration is late from the 16th of the month after its month.
const LATE_DAY = 16;
const FR_MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** « 2026-12-07 », 1 → « 2026-11 »: the month `back` months before the one of `iso`. */
function monthBack(iso, back) {
  const index = Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1 - back;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}
/** « 2026-11 » → « Novembre 2026 ». */
function monthLabel(month) {
  const label = FR_MONTH.format(new Date(`${month}-01T00:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
}
/** « 2026-11 » → « 2026-12-16 », the first day the month's declaration is late. */
function lateFrom(month) {
  const next = monthBack(`${month}-01`, -1);
  return `${next}-${String(LATE_DAY).padStart(2, '0')}`;
}

function createTouristTaxReportModel(database, finance) {
  // Rule 51 (review V3R-4) — an iCal key (`booking`) reads as its platform's label (`Booking`), through the same
  // ical_sources bridge as the platform predicates, then the app's display name. A minimal schema has no bridge.
  const labelOfKey = (() => {
    try {
      return database.prepare('SELECT platformLabel FROM ical_sources WHERE lower(platformKey) = lower(?) AND TRIM(COALESCE(platformLabel, \'\')) <> \'\' LIMIT 1');
    } catch { return null; }
  })();
  // One read asks the label of a platform key once, whatever the number of rows (`labels` is reset by each report).
  let labels = new Map();
  const channelLabel = (platform) => {
    if (isDirectChannel(platform)) return 'Direct';
    const key = platform == null ? '' : String(platform);
    if (labels.has(key)) return labels.get(key);
    const bridged = labelOfKey && platform ? labelOfKey.get(key) : null;
    const label = platformDisplayName(bridged ? bridged.platformLabel : platform);
    labels.set(key, label);
    return label;
  };

  // Rules 19, 19bis — a stay split per property is one row per property.
  const platformRowsOf = (row) => {
    const parts = touristTaxSplitOf(row.reservationId);
    return parts ? splitRows(row, parts, { platform: true }) : [row];
  };
  const ourRowsOf = (row) => {
    const parts = row.addedGuestsRow ? null : touristTaxSplitOf(row.reservationId);
    return parts ? splitRows(row, parts) : [row];
  };

  // specs/reservations/domain-privatization.md rule 19bis — a ticked property part whose tax rose and was collected since its tick: its « Complément de taxe de séjour » row, listed in the
  // month of that collection (as the single fiche's, tourist-tax-declared-checkbox rule 11). Read from the split seam, never from the plugin's tables.
  function splitComplementRows({ start, endExclusive }) {
    const stays = database.prepare(`
      SELECT r.*, p.name AS propertyName, c.firstName, c.lastName
      FROM read_reservations r
      JOIN read_properties p ON p.id = r.propertyId
      JOIN read_clients c ON c.id = r.clientId
      WHERE r.kind = 'reservation'
        AND ${weRemitSql(database)}
        AND (r.complementPaid = 1 OR r.endOfStayComplementPaid = 1)
        AND DATE(r.endDate, '-1 day') < ?
        AND MAX(DATE(r.endDate, '-1 day'), COALESCE(DATE(r.complementPaidDate), DATE(r.endDate, '-1 day')),
                COALESCE(DATE(r.endOfStayComplementPaidDate), DATE(r.endDate, '-1 day'))) >= ?
    `).all(endExclusive, start);
    return stays.flatMap((stay) => {
      const parts = touristTaxSplitOf(stay.id);
      if (!parts) return [];
      const lastNight = addDays(String(stay.endDate).slice(0, 10), -1);
      const declarable = isTouristTaxDeclarable(database, stay);
      return parts.flatMap((part) => {
        const change = splitChangeOf(part, stay);
        if (!(change.diffCents > 0) || !change.collectedDay || !(change.shownCents > 0)) return [];
        const day = change.collectedDay > lastNight ? change.collectedDay : lastNight;
        if (day < start || day >= endExclusive) return [];
        return [splitComplementRow(part, stay, {
          nightsCount: nightsBetween(stay.startDate, stay.endDate),
          declarable,
          reservationName: `${stay.firstName || ''} ${stay.lastName || ''}`.trim(),
        })];
      });
    });
  }

  const properties = () => database.prepare(`SELECT id, name FROM read_properties ${PROPERTY_ORDER_SQL}`).all();
  // Rule 15 — the first month a stay could be declared in: its last night's.
  const firstStayMonth = () => {
    const row = database.prepare("SELECT MIN(DATE(endDate, '-1 day')) AS d FROM read_reservations WHERE kind = 'reservation'").get();
    return row && row.d ? String(row.d).slice(0, 7) : null;
  };

  // specs/tourist-tax/tourist-tax-list-readable-columns.md rule 5 — the accommodation a platform-remitted stay cost, HT, as the extraction rows read it; null when the stay cannot be priced.
  const stayAmountOf = (stay) => {
    let quote;
    try { quote = quoteStoredReservation(database, stay); } catch { return null; }
    if (!quote || quote.error) return null;
    return round2(netFirst(Number(quote.stayAccommodationPaid || 0), Number(quote.vatPercentageAccommodation || 0)).net);
  };

  // Rule 6 — attributed at the last night: no payment of ours gates a tax we never collect.
  function platformRemittedRows({ start, endExclusive }) {
    const rows = database.prepare(`
      SELECT r.*, p.name AS propertyName, c.firstName, c.lastName
      FROM read_reservations r
      JOIN read_properties p ON p.id = r.propertyId
      JOIN read_clients c ON c.id = r.clientId
      WHERE r.kind = 'reservation'
        AND NOT ${weRemitSql(database)}
        AND DATE(r.endDate, '-1 day') >= ?
        AND DATE(r.endDate, '-1 day') < ?
    `).all(start, endExclusive);
    return rows.flatMap((r) => {
      const figure = touristTaxFigureOfStoredReservation(database, r) || {};
      // The figure the fiche shows struck through: what the platform says it withheld, else the engine's estimate.
      // Platform-added-guests-tourist-tax rule 3 (amended 2026-12-09): the guests added since are ours, declared on their own row
      // (`getTouristTaxRows`) — this row carries the party the platform sold, never the whole live party twice.
      const added = Math.max(0, Number(r.touristTaxAddedGuestsAmount || 0));
      const soldAdults = added > 0
        ? (r.platformPaidAdults != null ? Number(r.platformPaidAdults) : Math.max(0, Number(r.adults || 0) - Number(r.touristTaxAddedGuestsAdults || 0)))
        : r.adults;
      const amount = figure.platformTouristTaxWithheld != null
        ? figure.platformTouristTaxWithheld
        : (figure.touristTaxSoldPartyTotal != null
          ? figure.touristTaxSoldPartyTotal
          : Math.max(0, Number(figure.touristTaxOriginalTotal || 0) - added));
      return platformRowsOf(platformStayRow({
        reservationId: r.id,
        propertyId: r.propertyId,
        propertyName: r.propertyName,
        reservationName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
        platformLabel: channelLabel(r.platform),
        startDate: r.startDate,
        endDate: r.endDate,
        nightsCount: nightsBetween(r.startDate, r.endDate),
        adults: soldAdults,
        children: r.children,
        teens: r.teens,
        babies: r.babies,
        taxAmount: round2(amount),
        stayAmount: stayAmountOf(r),
      }));
    });
  }

  // Rules 38, 42, 43 (D-HC15, D-HC18) — a stay we would remit (WE_REMIT) but whose tax is frozen at 0 € (D-HC10)
  // is listed as the platform's when the platform's MODE says it collects the tax (`collectsTouristTax = 1`, read
  // from the mode, never the name), with the amount it stated. Attached at its last night like every platform row
  // (rule 6), never by the day we were paid. Any other stay frozen at 0 € (direct, a platform that does not collect,
  // a property without tax) stays hidden.
  function frozenAtZeroPlatformRows({ start, endExclusive }) {
    const rows = database.prepare(`
      SELECT r.*, p.name AS propertyName, c.firstName, c.lastName
      FROM read_reservations r
      JOIN read_properties p ON p.id = r.propertyId
      JOIN read_clients c ON c.id = r.clientId
      WHERE r.kind = 'reservation'
        AND ${weRemitSql(database)}
        AND ${PLATFORM_COLLECTS_SQL}
        -- Rule 50 (D-HC21) — a tax WE collected at arrival (the fiche's « en complément », or the platform's mode)
        -- never went through the platform: the stay stays hidden. The tax page's own at-arrival reading.
        AND NOT ${taxOnArrivalSql(database)}
        AND DATE(r.endDate, '-1 day') >= ?
        AND DATE(r.endDate, '-1 day') < ?
    `).all(start, endExclusive);
    return rows
      .filter((r) => !isDirectChannel(r.platform) && finance.isTaxFrozenAtZero(r))
      .flatMap((r) => platformRowsOf(platformStayRow({
        reservationId: r.id,
        propertyId: r.propertyId,
        propertyName: r.propertyName,
        reservationName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
        platformLabel: channelLabel(r.platform),
        startDate: r.startDate,
        endDate: r.endDate,
        nightsCount: nightsBetween(r.startDate, r.endDate),
        adults: r.adults,
        children: r.children,
        teens: r.teens,
        babies: r.babies,
        taxAmount: round2(r.platformTouristTaxAmount),
        stayAmount: stayAmountOf(r),
      })));
  }

  // What the extraction row does not carry and the report shows: the babies it exempts, the channel's name.
  function staysById(ids) {
    // Rule 46 (review V2-8) — in chunks of 500: SQLite caps the bound parameters of one statement.
    const byId = new Map();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      database.prepare(`SELECT id, babies, platform FROM read_reservations WHERE id IN (${chunk.map(() => '?').join(', ')})`)
        .all(...chunk)
        .forEach((r) => byId.set(Number(r.id), r));
    }
    return byId;
  }

  /**
   * @param {{ period?, month?, quarter?, year?, from?, to?, propertyId?, declaration? }} params — query strings.
   * @param {{ dueOnly?: boolean }} options — never from a request: the home's reminder reads our rows still to declare only (no platform stay is priced, no declared stay replayed).
   * @returns {{ ok: true, data: object } | { ok: false, status: number, error: string }}
   */
  function getReport(params = {}, { dueOnly = false } = {}) {
    labels = new Map();
    const today = params.today || todayIso();
    const resolved = resolveTaxPeriod({ ...params, period: params.period || 'month', today });
    if (!resolved.ok) return { ok: false, status: 400, error: resolved.error };
    const declaration = params.declaration == null || params.declaration === '' ? 'all' : params.declaration;
    if (!DECLARATION_FILTERS.includes(declaration)) return { ok: false, status: 400, error: MESSAGES.badDeclaration };
    const all = properties();
    let propertyId = null;
    if (params.propertyId != null && params.propertyId !== '') {
      propertyId = /^\d+$/.test(String(params.propertyId)) ? Number(params.propertyId) : NaN;
      if (!all.some((p) => p.id === propertyId)) return { ok: false, status: 400, error: MESSAGES.unknownProperty };
    }

    const { window } = resolved;
    const span = { start: window.from, endExclusive: window.coveredToExclusive };
    const onProperty = (row) => propertyId == null || Number(row.propertyId) === propertyId;
    const rows = finance.getTouristTaxRows({ ...span, undeclaredOnly: dueOnly });
    const extra = staysById([...new Set(rows.map((r) => Number(r.reservationId)))]);
    const ourRows = rows.flatMap((row) => {
      const stay = extra.get(Number(row.reservationId)) || {};
      return ourRowsOf(ourStayRow(row, { babies: stay.babies, platformLabel: channelLabel(stay.platform) }));
    }).filter(onProperty);
    ourRows.push(...splitComplementRows(span).filter(onProperty));
    const platformRows = dueOnly ? [] : [...platformRemittedRows(span), ...frozenAtZeroPlatformRows(span)].filter(onProperty);
    const report = buildTouristTaxReport({ ourRows, platformRows, declaration });
    // Rule 34 — a stay is attributed by its end, so a night of the register may lie outside the window read: each
    // night says so, and the report says whether any does (the page explains it once).
    const nights = report.nights.map((n) => ({ ...n, outsideWindow: n.date < window.from || n.date > window.coveredTo }));
    const columns = { ...report.columns, nightsOutsideWindow: nights.some((n) => n.outsideWindow) };

    return {
      ok: true,
      data: {
        window,
        filters: { propertyId, declaration },
        today,
        currentMonth: today.slice(0, 7),
        properties: all,
        choices: periodChoices({ firstMonth: firstStayMonth(), today, window }),
        ...report,
        nights,
        columns,
      },
    };
  }

  /**
   * Rule 57 — « Marquer {logement} déclaré »: one call ticks every row of that logement the window still has to declare and
   * can declare (the report's own `declarable` and `remittedBy: 'us'`: never a platform's stay), each through the single
   * tick of tourist-tax-declared-checkbox.md. All or nothing.
   * @returns {{ ok: true, data: { declaredCount: number, skippedCount: number } } | { ok: false, status: number, error: string }}
   */
  function declareProperty(params = {}) {
    if (params.propertyId == null || params.propertyId === '') return { ok: false, status: 400, error: MESSAGES.unknownProperty };
    const read = getReport({ ...params, declaration: 'todo' });
    if (!read.ok) return read;
    const rows = read.data.stays.filter((r) => r.remittedBy === 'us' && !r.declared);
    const due = rows.filter((r) => r.declarable);
    try {
      database.transaction(() => {
        due.forEach((r) => {
          const done = finance.setTouristTaxDeclared({
            reservationId: r.reservationId, declared: true, addedGuests: Boolean(r.addedGuestsRow), propertyId: r.splitPropertyId,
          });
          if (!done.ok) throw Object.assign(new Error(done.error), { refusal: done });
        });
      })();
    } catch (e) {
      if (e.refusal) return { ok: false, status: e.refusal.status || 400, error: e.refusal.error };
      throw e;
    }
    return { ok: true, data: { declaredCount: due.length, skippedCount: rows.length - due.length } };
  }

  /**
   * specs/tourist-tax/tourist-tax-declaration-due-alert.md rules 1-4 — the (month, logement) declarations still to make:
   * the six finished months before the current one, newest first, each logement of the report with something of ours
   * left to declare. `today` is injectable for tests; it is never read from a request.
   * @returns {{ today: string, lines: Array<{ month, monthLabel, propertyId, propertyName, amount, staysCount, late }> }}
   */
  function getDeclarationsDue({ today = todayIso() } = {}) {
    const lines = [];
    for (let back = 1; back <= DECLARATION_MONTHS_READ; back += 1) {
      const month = monthBack(today, back);
      const read = getReport({ period: 'month', month, today }, { dueOnly: true });
      if (!read.ok) throw new Error(read.error);
      for (const entry of read.data.byProperty) {
        if (!(entry.declarableRowsCount > 0)) continue;
        lines.push({
          month,
          monthLabel: monthLabel(month),
          propertyId: entry.propertyId,
          propertyName: entry.propertyName,
          amount: entry.remainingAmount,
          staysCount: entry.staysCount,
          late: today >= lateFrom(month),
        });
      }
    }
    return { today, lines };
  }

  return { getReport, declareProperty, getDeclarationsDue };
}

const defaultModel = createTouristTaxReportModel(db, financeModel);
defaultModel.buildModel = (database) => createTouristTaxReportModel(database, financeModel.buildModel(database));
defaultModel.MESSAGES = MESSAGES;

module.exports = defaultModel;
