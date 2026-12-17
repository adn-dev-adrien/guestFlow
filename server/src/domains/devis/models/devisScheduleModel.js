/**
 * Devis payment schedule and enrichment — quote validity, the deposit/balance schedule a devis
 * resolves to (single-payment restore, legacy channel normalisation), the payment offer snapshot,
 * and `enrichDevis` (the row shaped for the API). Built by `devisModel.js` on the shared model context.
 */

const vatRegimeModel = require('../../finance/models/vatRegimeModel');
const { isGeneralDepositOff, areQuoteInstallmentsEnabled } = require('../../settings/utils/directPaymentPolicy');
const {
  buildPaymentOffer, resolveQuoteInstallments, installmentsEligible, installmentControl, offerChangedSinceSent,
} = require('../../pricing/utils/quoteInstallmentOffer');
const { referenceNumberOf } = require('../../pricing/utils/transferReference');
const { roundMoney } = require('../../pricing/utils/devisHelpers');
const {
  resolveDepositDueDate, resolveBalanceDueDate, owesSinglePaymentByValidity, devisPromiseDueDate,
} = require('../../pricing/utils/paymentSchedule');
const { stayDiscountColumnsOf } = require('../../pricing/utils/stayDiscountStored');
const {
  isDevisExpired, isDevisExtendable, devisValidUntil, readQuoteValidityDays: readValidityDaysOf,
} = require('../../pricing/utils/devisValidity');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { originDisplay } = require('../../../shared/attributionChannel');
const { todayIso } = require('../../../shared/localDate');
const { stayScheduleSettings } = require('../../catalogue/utils/stayComposers');
const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');
const reservationWrites = require('../../reservations/models/devisWritesModel');
const { createdDayOf, parseJsonArray, isDirectLabel, devisChannelOf } = require('../utils/devisRowHelpers');

function buildDevisSchedule(ctx) {
  const { database, HAS_CUSTOM_IN_COMPLEMENT, HAS_OPTION_DISPLAY_TO_CLIENT, hasReservationColumn } = ctx;
  // ---- settings access ----
  // Read `quoteValidityDays` from the SAME database handle the model was given so tests can
  // override it on their isolated DBs (the prod-bound `settingsModel.read()` would otherwise
  // ignore the test-DB row). Returns 30 as the documented fallback.
  function readQuoteValidityDays() {
    return readValidityDaysOf(database);
  }

  // §3.2 rule 7 reading R32-RES-M1 — the stored row's validity read for `startDate` (its own when omitted).
  function validUntilOf(row, { startDate, reissueExpired = false } = {}) {
    return devisValidUntil({
      stored: row?.validUntil || null,
      storedStartDate: row?.startDate || null,
      createdDay: createdDayOf(row?.createdAt),
      startDate: startDate || row?.startDate || null,
      today: todayIso(),
      quoteValidityDays: readQuoteValidityDays(),
      reissueExpired,
    });
  }

  // ---- payment schedule ----
  function readDepositEnabled(propertyId) {
    try {
      const row = database.prepare('SELECT depositEnabled FROM read_properties WHERE id = ?').get(Number(propertyId));
      return row ? row.depositEnabled : undefined;
    } catch { return undefined; }
  }

  function resolvePaymentSchedule(row, stayProperty) {
    // Rule 20 — a composed stay (a privatization) owes its plugin's schedule, not its lead property's.
    const property = stayScheduleSettings(database, row, stayProperty);
    const totalStayPrice = roundMoney(Number(row.finalPrice || 0) + Number(row.touristTaxTotal || 0));
    // specs/payments/property-deposit-switch.md rule 8 — a logement whose « Acompte » switch is OFF derives no
    // acompte at all. Undefined (a property read without the column) counts as ON, like the engine.
    // specs/payments/quote-full-or-installments.md rule 3 — the establishment's general « Acompte » switch reads as the logement's: no acompte.
    const generalDepositOff = isGeneralDepositOff(database);
    const propertyDepositOff = generalDepositOff || (property?.depositEnabled !== undefined
      && property?.depositEnabled !== null
      && Number(property.depositEnabled) !== 1);
    const depositPercent = propertyDepositOff ? 0 : Number(property?.depositPercent || 0);
    // The acompte/solde SPLIT belongs to the pricing engine (specs/tourist-tax/tourist-tax-on-solde.md rule 1: the
    // acompte is computed on the accommodation alone, the whole tourist tax rides on the solde), and
    // `create`/`update` already store what it decided. Re-deriving it here from the tax-INCLUSIVE total
    // made the devis screen and its PDF show an acompte a tax-share ABOVE the stored row, the guest's
    // email and the Qonto payment page — and above what the same stay owes once converted into a
    // reservation (specs/payments/payment-link-quote-parity.md §3.2).
    // A legacy row with no stored split at all (NULL — never 0, which is a legitimate « no acompte »
    // on a last-minute stay) keeps the historic derivation rather than displaying nothing.
    const hasStoredSplit = row.depositAmount != null && row.balanceAmount != null;
    // D23 (specs/payments/deposit-blocks-the-dates.md rule 19) — a devis whose solde falls on or before its validity
    // date carries no acompte, as the engine decides: a row stored with one (before the rule, or copied
    // from a reservation) reads as the single payment the engine, the link and the conversion use.
    const singlePayment = generalDepositOff || owesSinglePaymentByValidity({
      startDate: row.startDate, validUntil: row.validUntil, balanceDaysBefore: property?.balanceDaysBefore,
    });
    const storedDeposit = hasStoredSplit
      ? roundMoney(Number(row.depositAmount))
      : roundMoney(totalStayPrice * (depositPercent / 100));
    const storedBalance = hasStoredSplit
      ? roundMoney(Number(row.balanceAmount))
      : roundMoney(totalStayPrice - storedDeposit);
    const depositAmount = singlePayment ? 0 : storedDeposit;
    const balanceAmount = singlePayment ? roundMoney(storedDeposit + storedBalance) : storedBalance;
    // specs/payments/payment-schedule-and-cancellation.md §3.1 rule 5 — a devis promises its dates until its
    // validity date: that IS its acompte deadline. The solde keeps the stay-relative derivation,
    // clamped so it can never fall before the day the quote was issued.
    const depositDueDate = resolveDepositDueDate({
      kind: 'devis', hasDeposit: depositAmount > 0, validUntil: row.validUntil,
    });
    const balanceDueDate = resolveBalanceDueDate({
      hasBalance: balanceAmount > 0,
      startDate: row.startDate,
      bookingDate: row.createdAt,
      balanceDaysBefore: property?.balanceDaysBefore,
      // specs/payments/deposit-blocks-the-dates.md rule 7 — a direct devis with no acompte owes a single payment,
      // due on its validity date; the fiche and its PDF must read the same date as the engine.
      dueOnValidUntil: depositAmount === 0 && isDirectChannel(devisChannelOf(row.platform)),
      validUntil: generalDepositOff && isDirectChannel(devisChannelOf(row.platform)) ? devisPromiseDueDate({ validUntil: row.validUntil, bookingDate: todayIso() }) : row.validUntil,
    });
    return { depositAmount, balanceAmount, depositDueDate, balanceDueDate, totalStayPrice };
  }

  // THE schedule a stored devis reads as: its fiche, its PDF, and the columns `restoreSinglePayments` re-writes. Judged
  // on the validity the fiche shows and the engine prices (`validUntilOf`, a legacy NULL row's backfill included).
  // specs/payments/property-deposit-switch.md rule 8 — the switch feeds the schedule without widening the property payload
  // the fiche receives. Read apart and defensively: several unit suites build their own minimal `properties` table,
  // and a missing column means « acompte activé ».
  function scheduleReadOf(row, property) {
    return resolvePaymentSchedule(
      { ...row, validUntil: validUntilOf(row) },
      { ...property, depositEnabled: readDepositEnabled(row.propertyId) },
    );
  }

  /**
   * specs/payments/deposit-blocks-the-dates.md rule 20 — the columns of an open devis always agree with its read
   * (`scheduleReadOf`). A devis whose solde falls on or before its validity date reads as ONE payment (rule 19); a row
   * still holding an acompte there (stored before the rule, or its logement's « Solde dû … jours avant » changed since)
   * is re-written as that payment, and the open links billing the old split are withdrawn (`retireStaleLinks`: an open
   * acompte link stays payable only while the columns ask for it). Outside the window the same change of delay moves
   * the read's solde date: the columns follow it too (rule 25, audit R33b L1; same amounts, so no link is withdrawn).
   * A legacy row with no validity date is stamped with the date it reads on (rule 25, audit R33b L2), so the
   * conversion and the converted stay's promise read the one date the fiche shows. Run at every boot and after every
   * save of a logement (`propertyId`). A converted devis is never touched: its stay holds what was paid. Returns the
   * re-stored ids.
   */
  function restoreSinglePayments({ propertyId = null } = {}) {
    const byProperty = propertyId != null;
    const rows = database.prepare(`SELECT * FROM read_reservations WHERE kind = 'devis' AND convertedReservationId IS NULL
      AND COALESCE(devisStatus, 'draft') != 'converted'${byProperty ? ' AND propertyId = ?' : ''}`)
      .all(...(byProperty ? [Number(propertyId)] : []));
    const restored = [];
    for (const row of rows) {
      const property = database.prepare('SELECT id, depositPercent, balanceDaysBefore FROM read_properties WHERE id = ?').get(row.propertyId);
      if (!property) continue;
      const stampValidUntil = row.validUntil ? null : validUntilOf(row);
      const read = scheduleReadOf(row, property);
      const same = !stampValidUntil && row.depositAmount != null && row.balanceAmount != null
        && roundMoney(Number(row.depositAmount)) === read.depositAmount && (row.depositDueDate || null) === (read.depositDueDate || null)
        && roundMoney(Number(row.balanceAmount)) === read.balanceAmount && (row.balanceDueDate || null) === (read.balanceDueDate || null);
      if (same) continue;
      database.transaction(() => {
        const before = ctx.snapshotFromDb(row.id);
        reservationWrites.updateReservationsDepositAmount(database, read.depositAmount, read.depositDueDate || null, read.balanceAmount, read.balanceDueDate || null, stampValidUntil, row.id);
        ctx.addHistoryEntry(row.id, 'update', ctx.computeAuditChanges(before, ctx.snapshotFromDb(row.id)));
      })();
      ctx.retireStaleLinks(row.id);
      restored.push(row.id);
    }
    return restored;
  }

  /**
   * specs/devis/devis-extras-parity-and-price-lock.md rule 23 (D-L2-6/D-L2-7) — a devis is direct and nothing else. A row stored on
   * another channel (a named platform, or a channel that counts as direct) is written as `direct`, and an open one has its price
   * columns refreshed from the engine read (`recomputeQuote`, the amount the Qonto link charges), so the fiche, its schedule, the
   * link and the conversion read ONE figure. A converted devis only changes label: its stay holds what was paid. Idempotent;
   * returns what it changed, or null when the row already is direct.
   */
  function normalizeChannelOf(id) {
    const row = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!row || isDirectLabel(row.platform)) return null;
    const open = !row.convertedReservationId && (row.devisStatus || 'draft') !== 'converted';
    const before = ctx.snapshotFromDb(row.id);
    let moved = false;
    database.transaction(() => {
      reservationWrites.updateReservationsPlatform(database, row.id);
      const quote = open ? ctx.recomputeQuote(row.id) : null;
      if (quote) {
        const columns = {
          totalPrice: roundMoney(quote.totalPrice),
          touristTaxRate: roundMoney(quote.touristTaxRate || 0),
          touristTaxTotal: roundMoney(quote.touristTaxTotal || 0),
          ...stayDiscountColumnsOf(quote),
          finalPrice: roundMoney(quote.finalPrice),
          depositAmount: roundMoney(quote.depositAmount),
          depositDueDate: quote.depositDueDate || null,
          balanceAmount: roundMoney(quote.balanceAmount),
          balanceDueDate: quote.balanceDueDate || null,
          complementAmount: roundMoney(quote.complementAmount || 0),
        };
        const names = Object.keys(columns).filter(hasReservationColumn);
        moved = ['finalPrice', 'touristTaxTotal', 'depositAmount', 'balanceAmount'].some((name) => roundMoney(Number(row[name] || 0)) !== columns[name]);
        reservationWrites.updateReservationsJoin(database, names.map((n) => `${n} = ?`).join(', '), ...names.map((name) => columns[name]), row.id);
      }
      ctx.addHistoryEntry(row.id, 'update', ctx.computeAuditChanges(before, ctx.snapshotFromDb(row.id)));
    })();
    if (moved) ctx.retireStaleLinks(row.id);
    return { id: row.id, from: row.platform, repriced: moved };
  }

  /** Every devis not stored as direct, normalized (`normalizeChannelOf`). Run at every boot, before `restoreSinglePayments`. Returns the ids. */
  function normalizeLegacyChannels() {
    const rows = database.prepare("SELECT id FROM read_reservations WHERE kind = 'devis' AND LOWER(TRIM(COALESCE(platform, 'direct'))) NOT IN ('', 'direct')").all();
    return rows.map((row) => normalizeChannelOf(row.id)).filter(Boolean).map((done) => done.id);
  }

  // ---- enrich (full devis with lines, client, property, schedule) ----
  // specs/payments/quote-full-or-installments.md §4.3 — what the guest is offered to pay: the whole amount, or three installments. The facts
  // are read here (setting, channel, state, schedule); the rules are `quoteInstallmentOffer`'s.
  function paymentOfferOf(row, schedule, validUntil, today) {
    const general = areQuoteInstallmentsEnabled(database);
    const stored = row.quoteInstallmentsOffered == null ? null : Number(row.quoteInstallmentsOffered);
    const { enabled, count } = resolveQuoteInstallments({ stored, storedCount: row.quoteInstallmentsCount, general });
    const direct = isDirectChannel(devisChannelOf(row.platform));
    const open = !row.convertedReservationId && (row.devisStatus || 'draft') !== 'converted';
    const offer = buildPaymentOffer({
      enabled,
      count,
      direct,
      open,
      startDate: row.startDate,
      validUntil,
      today,
      totalAmount: roundMoney(Number(schedule.depositAmount || 0) + Number(schedule.balanceAmount || 0)),
      referenceNumber: referenceNumberOf({ devisNumber: row.devisNumber }),
    });
    let snapshot = null;
    try { snapshot = row.quoteOfferSnapshot ? JSON.parse(row.quoteOfferSnapshot) : null; } catch { snapshot = null; }
    const eligible = installmentsEligible({ direct, open, startDate: row.startDate, validUntil, today });
    return {
      ...offer,
      control: installmentControl({ stored, general, count, open, eligible, changedSinceSent: open && offerChangedSinceSent(snapshot, offer.installments) }),
    };
  }

  // Rule 8 of the spec (« devis re-priced ») — the offer last printed or sent is kept as the guest holds it: the conversion on a payment
  // reads the dates and amounts « as printed », and a re-priced devis is told apart from the quote the guest paid for.
  function recordOfferSnapshot(id) {
    const devis = ctx.findById(id);
    if (!devis) return null;
    const printed = { ...devis.paymentOffer };
    delete printed.control;
    const snapshot = { ...printed, total: roundMoney(Number(devis.depositAmount || 0) + Number(devis.balanceAmount || 0)), printedAt: new Date().toISOString() };
    reservationWrites.updateReservationsQuoteOfferSnapshot(database, JSON.stringify(snapshot), Number(id));
    return snapshot;
  }

  // A download of the PDF is not a sending: it only guarantees that the conversion has a printed offer to read.
  function ensureOfferSnapshot(id) {
    const row = database.prepare("SELECT quoteOfferSnapshot FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    return row && !row.quoteOfferSnapshot ? recordOfferSnapshot(id) : null;
  }

  function enrichDevis(row) {
    if (!row) return null;
    // `titleEn` lets the PDF renderer swap to the English option name when the devis carries
    // pdfLanguage='en' (specs/devis/devis-english-language.md §3 rule 6). Since the translation catalogue
    // (specs/site/translation-catalogue.md) it no longer comes from a column: it is attached below, from
    // the catalogue, keeping the same name and the same meaning — NULL when untranslated.
    const options = database.prepare(`
      SELECT ro.*, o.title, o.priceType as optionPriceType, o.autoOptionType, o.autoFullNightThreshold,
        COALESCE(NULLIF(ro.totalPrice, 0), NULLIF(round(COALESCE(ro.unitPrice, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2), 0),
          round(COALESCE(o.price, 0) * COALESCE(ro.billedUnits, ro.quantity, 0), 2)) as originalTotalPrice,
        ro.offered as offered
      FROM read_reservation_options ro JOIN read_options o ON ro.optionId = o.id
      WHERE ro.reservationId = ?${HAS_OPTION_DISPLAY_TO_CLIENT ? ' AND COALESCE(o.displayToClient, 1) != 0' : ''}
    `).all(row.id);
    const customOptions = database.prepare(`
      SELECT rco.id as customOptionId, rco.description as title, rco.description, 1 as quantity,
        rco.amount as unitPrice, 1 as billedUnits, 'per_stay' as priceType,
        CASE WHEN COALESCE(rco.offered, 0) = 1 THEN 0 ELSE rco.amount END as totalPrice,
        rco.amount as originalTotalPrice, COALESCE(rco.offered, 0) as offered, ${HAS_CUSTOM_IN_COMPLEMENT ? 'COALESCE(rco.inComplement, 0)' : '0'} AS inComplement, 1 as isCustom
      FROM read_reservation_custom_options rco WHERE rco.reservationId = ?${notDepartureCharge(database, 'rco')} ORDER BY rco.sortOrder, rco.id
    `).all(row.id);
    const resources = database.prepare(`
      SELECT rr.*, r.name, r.priceType as resourcePriceType,
        COALESCE(NULLIF(rr.totalPrice, 0), NULLIF(round(COALESCE(rr.unitPrice, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2), 0),
          round(COALESCE(r.price, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2)) as originalTotalPrice,
        rr.offered as offered
      FROM read_reservation_resources rr JOIN read_resources r ON rr.resourceId = r.id WHERE rr.reservationId = ?
    `).all(row.id);
    // The scheduled occurrences and the hourly sessions are stored as JSON strings; the fiche wants
    // arrays — same contract as `GET /reservations/:id`, so the shared hydrator can read either
    // payload (specs/devis/devis-extras-parity-and-price-lock.md §4.3).
    for (const opt of options) opt.cardOccurrences = parseJsonArray(opt.cardOccurrences);
    for (const resource of resources) resource.sessions = parseJsonArray(resource.sessions);
    // One catalogue read for the whole devis, rather than one per line.
    require('../../emails/utils/translationResolver').attachEnglishNames(database, { options, resources });
    const nights = database.prepare('SELECT * FROM read_reservation_nights WHERE reservationId = ? ORDER BY date').all(row.id);
    const client = database.prepare('SELECT * FROM read_clients WHERE id = ?').get(row.clientId);
    const property = database.prepare('SELECT id, name, defaultCheckIn AS checkInTime, defaultCheckOut AS checkOutTime, defaultCautionAmount, depositPercent, balanceDaysBefore FROM read_properties WHERE id = ?').get(row.propertyId);
    // Validity state, decided here so the fiche only renders it (specs/devis/devis-extras-parity-and-price-lock.md
    // §3 rule 16). `validUntil` is resolved rather than echoed: a legacy row stored NULL, and the
    // operator still deserves to see the date their quote would carry; a row stored above its start − 2 reads
    // capped, its schedule with it (§3.2 rule 7 reading R32-RES-M1).
    const today = todayIso();
    const resolvedValidUntil = validUntilOf(row);
    const schedule = scheduleReadOf(row, property);
    const expired = isDevisExpired(row.validUntil, today);
    return {
      ...row,
      status: row.devisStatus,
      validUntil: resolvedValidUntil,
      expired,
      // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — only an expired quote still open may be
      // re-issued; the fiche offers « prolonger » on this flag alone.
      extendable: isDevisExtendable(row, today),
      // While the quote holds, its prices are frozen exactly like a saved reservation's (rule 13).
      pricingLocked: !expired,
      vatRegime: vatRegimeModel.forRow(database, row),
      ...schedule,
      paymentOffer: paymentOfferOf(row, schedule, resolvedValidUntil, today),
      options: [...options, ...customOptions],
      resources,
      nights,
      client,
      property,
      ...originDisplay(row),
    };
  }

  return { readQuoteValidityDays, validUntilOf, readDepositEnabled, resolvePaymentSchedule, restoreSinglePayments, normalizeChannelOf, normalizeLegacyChannels, recordOfferSnapshot, ensureOfferSnapshot, enrichDevis };
}

module.exports = { buildDevisSchedule };
