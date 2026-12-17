// « À vérifier » of the Suivi financier (specs/accounting/finance-data-checks.md). Read-only. Each check reads the rule
// that already defines its concept — the tax « Recalculer » would give (quoteStoredReservation), the stays the
// tourist-tax page lists and their « Déclarée » tick (financeModel.getTouristTaxRows, the extraction's own rows), the platform stay
// of the finance dashboard (isPlatformStay), the iCal placeholder client (isPlaceholderClient) — and only
// decides which stays of the exercise it lists.

const financeWrites = require('../../reservations/models/financeWritesModel');
const db = require('../../../database');
const financeModel = require('./financeModel');
const fiscalYearUtil = require('../utils/fiscalYear');
const { exerciseMonths } = require('../utils/exerciseOverview');
const { quoteStoredReservation } = require('../../reservations/utils/storedReservationQuote');
const { isTouristTaxRemittedByOwner } = require('../../pricing/utils/pricing');
const { isPlaceholderClient } = require('../../clients/utils/placeholderClient');
const { isPlatformStay } = require('./financeDashboardModel');
const { platformDisplayName } = require('../../../shared/attributionChannel');
const { round2 } = require('../../pricing/utils/paymentStatus');
const { isTouristTaxFrozen } = require('../../pricing/utils/touristTaxFreeze');
const { ourStayRow, reportTotals } = require('../../pricing/utils/touristTaxReport');
const shape = require('../utils/financeDataChecks');

const nextMonthStart = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${String(y + 1).padStart(4, '0')}-01-01` : `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-01`;
};

const H = financeModel.helpers;
const UNKNOWN_EXERCISE = 'Exercice inconnu.';

function createDataChecksModel(database, finance) {
  const columns = () => new Set(database.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name));

  // Rule 1 — the exercise and the logement, read as the dashboard reads them.
  // Rule 22 (D-HC16) — a repeated `fiscalYear` (an array from the query string) is refused; one unusable value
  // still reads as the current exercise.
  function context({ fiscalYear, propertyId } = {}) {
    if (fiscalYear != null && typeof fiscalYear !== 'string' && typeof fiscalYear !== 'number') {
      return { ok: false, status: 400, error: UNKNOWN_EXERCISE, code: 'UNKNOWN_EXERCISE' };
    }
    const today = H.todayIso();
    const endMonth = H.getFiscalYearEndMonth(database);
    const exercise = fiscalYearUtil.resolve(endMonth, { key: fiscalYear, today });
    let scopedId = null;
    if (propertyId != null && propertyId !== '') {
      scopedId = Number(propertyId);
      const known = Number.isInteger(scopedId) && database.prepare('SELECT 1 FROM read_properties WHERE id = ?').get(scopedId);
      if (!known) return { ok: false, status: 400, error: 'Logement inconnu.' };
    }
    return { ok: true, today, exercise, propertyId: scopedId };
  }

  // Rule 5 — the stays a stay check looks at: a reservation, not cancelled, over (today > endDate, the
  // tourist tax's own « terminé », D16), whose last night falls in the exercise, of the logement asked.
  function finishedStays(ctx) {
    const cols = columns();
    const optional = (name) => (cols.has(name) ? `r.${name}` : `NULL AS ${name}`);
    return database.prepare(`
      SELECT r.*, ${optional('reservationNumber')}, ${optional('requestOrigin')}, ${optional('platformGrossAmount')},
             p.name AS propertyName, c.firstName, c.lastName
        FROM read_reservations r
        JOIN read_properties p ON p.id = r.propertyId
        LEFT JOIN read_clients c ON c.id = r.clientId
       WHERE r.kind = 'reservation'
         AND r.cancelledAt IS NULL
         AND r.endDate < ?
         AND DATE(r.endDate, '-1 day') >= ? AND DATE(r.endDate, '-1 day') <= ?
         ${ctx.propertyId != null ? 'AND r.propertyId = ?' : ''}
       ORDER BY r.endDate, r.id
    `).all(ctx.today, ctx.exercise.from, ctx.exercise.to, ...(ctx.propertyId != null ? [ctx.propertyId] : []));
  }

  const yearOf = (ctx) => ctx.today.slice(0, 4);
  const stayItem = (ctx, stay, detail, withGuest = true) => ({
    reservationId: Number(stay.id),
    label: shape.stayLabel(stay, { year: yearOf(ctx), withGuest: withGuest && !isPlaceholderClient(stay) }),
    detail,
  });

  // Rule 6 — a stay whose tax WE remit carries 0 € while the tax « Recalculer » would give is above 0.
  // Rule 19 (D-HC10) — only a tax not yet frozen, for a platform stay: a 0 € frozen with the money collected or the
  // declaration made is never ours to remit, whatever the platform's mode became since. A direct stay never changes
  // mode — its tax is always ours — so its frozen 0 € is a miss, not a mode change.
  // Rule 24 — a stay whose missing tax the operator accepted leaves the check for the « acceptée » one, until restored.
  function touristTaxMissing(ctx, stays) {
    const items = [];
    const accepted = [];
    for (const stay of stays) {
      if (round2(Number(stay.touristTaxTotal || 0)) !== 0) continue;
      const platform = String(stay.platform || 'direct').toLowerCase();
      if (isPlatformStay(stay) && isTouristTaxFrozen(database, stay)) continue;
      if (!isTouristTaxRemittedByOwner(database, stay.propertyId, platform, stay.touristTaxModeSnapshot)) continue;
      const quote = quoteStoredReservation(database, stay, { freezeTouristTax: false });
      if (!quote || quote.error || !quote.touristTaxRemittedByOwner) continue;
      const expected = round2(Number(quote.touristTaxTotal || 0));
      if (expected <= 0) continue;
      const detail = shape.expectedTaxDetail(expected);
      if (stay.touristTaxMissingAcknowledgedAt) accepted.push({ ...stayItem(ctx, stay, detail), actionLabel: shape.RESTORE_ACTION_LABEL });
      else items.push({ ...stayItem(ctx, stay, detail), actionLabel: shape.ACCEPT_ACTION_LABEL });
    }
    return [shape.buildCheck('tourist-tax-missing', items), shape.buildCheck('tourist-tax-missing-accepted', accepted)];
  }

  // Rule 24 — accept (or restore) the missing tax of one stay: stored per stay, nothing else reads it.
  function setTouristTaxMissingAccepted({ reservationId, accepted }) {
    const id = Number(reservationId);
    const stay = Number.isInteger(id) && database.prepare("SELECT id FROM read_reservations WHERE id = ? AND kind = 'reservation'").get(id);
    if (!stay) return { ok: false, status: 404, error: 'Réservation non trouvée' };
    financeWrites.setTouristTaxMissingAcknowledgedAt(database, accepted ? new Date().toISOString() : null, id);
    return { ok: true, data: { accepted: Boolean(accepted) } };
  }

  // Rule 7 — a past month of the exercise whose tax is not all ticked « Déclarée ». Rule 18 — ONE read of the shared
  // declaration rows over every judged month (financeModel.getTouristTaxRows), split by the day each row is attached
  // to; rule 20 (D-HC13) — the « reste » of a month is the tax page's own figure (touristTaxReport.reportTotals), and
  // the part not declarable yet is named.
  function touristTaxUndeclared(ctx) {
    const anyTick = database.prepare(`
      SELECT 1 AS found FROM read_reservations WHERE kind = 'reservation' AND touristTaxDeclaredAt IS NOT NULL LIMIT 1
    `).get();
    const currentMonth = ctx.today.slice(0, 7);
    const startMonth = anyTick ? ctx.exercise.from.slice(0, 7) : null;
    const months = startMonth
      ? exerciseMonths(ctx.exercise.from, ctx.exercise.to).map((m) => m.month).filter((m) => m < currentMonth && m >= startMonth)
      : [];
    if (months.length === 0) return shape.buildCheck('tourist-tax-undeclared', []);
    const span = { start: `${months[0]}-01`, endExclusive: nextMonthStart(months[months.length - 1]) };
    const byMonth = new Map(months.map((m) => [m, []]));
    for (const row of finance.getTouristTaxRows(span)) {
      if (ctx.propertyId != null && Number(row.propertyId) !== ctx.propertyId) continue;
      const list = byMonth.get(String(row.declarationDay || '').slice(0, 7));
      if (list) list.push(ourStayRow(row));
    }
    const items = [];
    for (const [month, rows] of byMonth) {
      const amount = reportTotals(rows, []).remainingAmount;
      if (!(amount > 0)) continue;
      const open = rows.filter((r) => !r.declared && r.taxAmount > 0);
      const notDeclarable = round2(open.filter((r) => !r.declarable).reduce((sum, r) => sum + r.taxAmount, 0));
      const stays = new Set(open.map((r) => r.reservationId)).size;
      items.push({
        month, label: shape.monthItemLabel(month), detail: shape.undeclaredDetail(amount, stays, notDeclarable),
        amount, notDeclarableAmount: notDeclarable, stays,
      });
    }
    return shape.buildCheck('tourist-tax-undeclared', items);
  }

  // Rule 8 — a finished platform stay whose « Montant total payé par le client » was never typed.
  function platformPaymentMissing(ctx, stays) {
    const items = stays
      .filter((stay) => isPlatformStay(stay) && (stay.platformGrossAmount == null || stay.platformGrossAmount === ''))
      .map((stay) => stayItem(ctx, stay, `Canal : ${platformDisplayName(stay.platform)}`));
    return shape.buildCheck('platform-payment-missing', items);
  }

  // Rule 9 — a finished stay still held by the client the iCal import made up.
  function guestNameMissing(ctx, stays) {
    const items = stays
      .filter((stay) => isPlaceholderClient(stay))
      .map((stay) => stayItem(ctx, stay, shape.placeholderClientDetail(stay), false));
    return shape.buildCheck('guest-name-missing', items);
  }

  // D-L2-7 (devis-extras-parity-and-price-lock rule 23) — a devis is direct and nothing else: any devis still stored on another channel is listed (the boot migration leaves none).
  function devisChannel(ctx) {
    const items = database.prepare(`
      SELECT r.id, r.platform, r.startDate, r.endDate, p.name AS propertyName, c.firstName, c.lastName
        FROM read_reservations r
        JOIN read_properties p ON p.id = r.propertyId
        LEFT JOIN read_clients c ON c.id = r.clientId
       WHERE r.kind = 'devis' AND LOWER(TRIM(COALESCE(r.platform, 'direct'))) NOT IN ('', 'direct')
         ${ctx.propertyId != null ? 'AND r.propertyId = ?' : ''}
       ORDER BY r.startDate, r.id
    `).all(...(ctx.propertyId != null ? [ctx.propertyId] : [])).map((devis) => ({
      devisId: Number(devis.id),
      label: shape.stayLabel({ ...devis, id: devis.id, reservationNumber: `Devis #${devis.id}` }, { year: yearOf(ctx), withGuest: !isPlaceholderClient(devis) }),
      detail: `Canal : ${platformDisplayName(devis.platform)}`,
    }));
    return shape.buildCheck('devis-channel', items);
  }

  function getDataChecks(params = {}) {
    const ctx = context(params);
    if (!ctx.ok) return ctx;
    const stays = finishedStays(ctx);
    const { pendingCount, checks } = shape.assemble([
      ...touristTaxMissing(ctx, stays),
      touristTaxUndeclared(ctx),
      platformPaymentMissing(ctx, stays),
      guestNameMissing(ctx, stays),
      devisChannel(ctx),
    ]);
    const { key, label, from, to } = ctx.exercise;
    return {
      ok: true,
      data: { exercise: { key, label, from, to }, propertyId: ctx.propertyId, asOf: ctx.today, pendingCount, checks },
    };
  }

  return { getDataChecks, setTouristTaxMissingAccepted };
}

const defaultModel = createDataChecksModel(db, financeModel);
defaultModel.buildModel = (database) => createDataChecksModel(database, financeModel.buildModel(database));
defaultModel.create = createDataChecksModel;

module.exports = defaultModel;
