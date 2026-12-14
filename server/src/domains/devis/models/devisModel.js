/**
 * Devis model — devis are now rows in the unified `reservations` table with `kind='devis'`
 * (their lines live in the `reservation_*` children). This model is the sole devis-domain DB access:
 * list, enrich, CRUD (create + update share one persist helper), status, history/audit, the payment
 * schedule, and the two convert flows. Pricing comes from the shared engine (`calculateReservationQuote`).
 *
 * The devis-specific `status` is stored in `reservations.devisStatus`; reads alias it back to `status`
 * to keep the devis API contract unchanged. Every devis read/write is scoped to `kind='devis'`.
 *
 * `create`/`update`/… return `{ ok, status?, data }` or `{ error, status }` so the controller stays thin.
 * Exports a default model bound to the production DB, and a `buildModel(db)` factory for tests.
 */

const db = require('../../../database');
const { withComposedPropertyLabel, composes } = require('../../reservations/utils/stayComposers');
const vatRegimeModel = require('../../finance/models/vatRegimeModel');
const { isGeneralDepositOff, areQuoteInstallmentsEnabled } = require('../../payments/utils/directPaymentPolicy');
const { buildPaymentOffer } = require('../../pricing/utils/quoteInstallmentOffer');
const { referenceNumberOf } = require('../../payments/utils/transferReference');
const { calculateReservationQuote } = require('../../pricing/utils/pricing');
const { stayDatesRefusal, entryDateMessage, stayItemDatesRefusal } = require('../../reservations/utils/stayDates');
const { lineInputRefusal } = require('../../pricing/utils/lineInputBounds');
const { partyOf, nightsOf, typedCountAlerts, typedCountsErrorPayload } = require('../../reservations/utils/typedCounts');
const { capitalizeFirst } = require('../../emails/utils/textFormatters');
const { roundMoney } = require('../utils/devisHelpers');
const { parisLocalIso } = require('../../../shared/parisDateTime');
const {
  resolveDepositDueDate, resolveBalanceDueDate, owesSinglePaymentByValidity, devisPromisesOnePayment, devisPromiseHeld, devisPromiseDueDate,
} = require('../../payments/utils/paymentSchedule');
const { buildHistoryRows } = require('../../reservations/utils/reservationAudit');
const { stayDiscountColumnsOf } = require('../../pricing/utils/stayDiscountStored');
const {
  stayDiscountOf, stayDiscountFields, stayDiscountHistoryText, hasStayDiscountFields, stayDiscountRefusal,
} = require('../../pricing/utils/stayDiscountInput');
const { buildHistoryNameContext } = require('../../reservations/models/historyNamesModel');
const { assignReservationNumberIfMissing } = require('../../reservations/utils/reservationNumber');
const propertyOptionDefaultsModel = require('../../catalogue/models/propertyOptionDefaultsModel');
const bookingLinesModel = require('../../reservations/models/bookingLinesModel');
const {
  isDevisExpired, isDevisExtendable, computeValidUntil, devisValidUntil, readQuoteValidityDays: readValidityDaysOf,
} = require('../utils/devisValidity');
const { isDirectChannel } = require('../../calendar/utils/platformNameFormat');
const { originDisplay } = require('../../reservations/utils/attributionChannel');
const { devisListRow } = require('../utils/devisListRow');
const { getTodayIsoDate } = require('../../reservations/utils/reservationHelpers');
const { todayIso } = require('../../../shared/localDate');
const { bookingDayOf } = require('../../finance/utils/vatRegime');
const { carriesMoney } = require('../../clients/utils/deletionGuard');
const { PRE_ARRIVAL_TYPES } = require('../../finance/constants/paymentLinks');

// Helpers shared between create + convertFromReservation
// (specs/devis/devis-pdf-and-tourist-tax-fixes.md §3).

// Property default-options merge — shared with the public live quote so preview == devis (the function
// moved to utils/propertyDefaultOptions; re-exported via __test for the existing devis tests).
const { mergePropertyDefaultsIntoPayload, carriedOfferedDefaultsToRestore } = require('../../catalogue/utils/propertyDefaultOptions');
const { carriedIncludedServicesToRestore } = require('../../reservations/utils/composedIncludedServices');
const { isPerPersonCardOption } = require('../../reservations/utils/mealPortions');
const settingsModel = require('../../settings/models/settingsModel');
const quotePostProcessors = require('../../pricing/utils/quotePostProcessors');
const insuranceOffer = require('../../reservations/utils/insuranceOffer');
const resourceOffer = require('../../catalogue/utils/resourceOffer');
const staySeams = require('../../reservations/utils/staySeams');
const { stayScheduleSettings } = require('../../reservations/utils/stayComposers');
const { provenComplementAmount } = require('../../reservations/models/createdComplementRepair');
const { roundMoneyStrict } = require('../../../shared/money');
const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');
const { numberRepeatedCustomLines, isPricedCustomLine } = require('../../pricing/utils/pricing/storedLines');

/**
 * Now, in UTC, as `YYYY-MM-DD HH:MM:SS` matching SQLite's `datetime('now')` format. Used as
 * the explicit `createdAt` binding for INSERTs that should never end up with an empty
 * value (specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.1 rule 1). A stored timestamp only: the
 * day a devis is dated or expires is the operator's, `todayIso()` / `createdDayOf()` (rule 23).
 */
function sqliteNow() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

// The operator's calendar day a stored UTC `createdAt` fell on; a blank one is a devis created now
// (specs/devis/devis-pdf-and-tourist-tax-fixes.md rule 23).
function createdDayOf(createdAt) {
  return bookingDayOf(createdAt) || todayIso();
}

// A JSON column read back as text → the array the client expects. Anything unparseable reads empty.
function parseJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

const DEVIS_HISTORY_FIELD_LABELS = {
  propertyId: 'Logement', clientId: 'Client', startDate: 'Date arrivée', endDate: 'Date départ',
  adults: 'Adultes', children: 'Enfants', teens: 'Ados', babies: 'Bébés',
  singleBeds: 'Lits simples', doubleBeds: 'Lits doubles', babyBeds: 'Lits bébé',
  checkInTime: 'Heure arrivée', checkOutTime: 'Heure départ', platform: 'Plateforme',
  totalPrice: 'Prix hébergement', customPrice: 'Prix personnalisé', touristTaxRate: 'Taux taxe de séjour',
  touristTaxTotal: 'Taxe de séjour', discountPercent: 'Réduction (%)', stayDiscount: 'Réduction sur le séjour', finalPrice: 'Prix final',
  depositAmount: 'Acompte', depositDueDate: 'Date acompte', balanceAmount: 'Solde',
  balanceDueDate: 'Date solde', status: 'Statut', notes: 'Notes',
};

// The quote e-mail sent on its own after a website request is no operator action (specs/emails/site-quote-email.md rule 4): it
// neither makes the devis « sent » nor stops the visitor from changing it.
const SITE_QUOTE_EXCLUDED = "AND l.templateId NOT IN (SELECT id FROM email_templates WHERE stableKey = 'site_quote')";

// specs/devis/devis-extras-parity-and-price-lock.md rule 23 (owner, 2026-12-10) — a devis is always a direct sale: a body that names a platform channel is refused.
function devisChannelRefusal(payload) {
  if (payload && !isDirectLabel(payload.platform)) {
    return { error: 'Un devis se fait en vente directe.', status: 400, code: 'DEVIS_DIRECT_ONLY' };
  }
  return null;
}

// Rule 23 (D-L2-7) — « direct » and nothing else: a counts-as-direct channel (Lodgify) is no more a devis channel than a named platform.
function isDirectLabel(platform) {
  return platform == null || String(platform).trim() === '' || String(platform).trim().toLowerCase() === 'direct';
}

// A devis is read as direct (rule 23): a channel stored before the rule goes out as `direct` on every path the server builds itself
// (« Prolonger », a website request, the schedule, the conversion). The startup migration (`normalizeLegacyChannels`) makes the rows say it.
function devisChannelOf(platform) {
  return isDirectLabel(platform) ? platform : 'direct';
}

function createModel(database) {
  // Whether the `reservations` table carries the bilingual-PDF language column at model build
  // time. Pre-existing test DBs that build their own minimal schema may omit it — when absent
  // the SQL drops the column ref so those tests keep passing. Production / dev DBs always have
  // it (the column migration runs at boot in `database.js`).
  const HAS_PDF_LANGUAGE_COL = (() => {
    try {
      return database.prepare("PRAGMA table_info(reservations)").all().some((c) => c.name === 'pdfLanguage');
    } catch { return false; }
  })();
  // Internal-only options (specs/linen/laundry-bath-mat.md §3 rule 11) are excluded from the devis (a
  // client document). Guarded so minimal schemas without the column keep every option.
  // The minimal schemas of the unit tests may lack the « Compl. » column of the custom lines.
  const HAS_CUSTOM_IN_COMPLEMENT = (() => {
    try { return database.prepare('PRAGMA table_info(reservation_custom_options)').all().some((c) => c.name === 'inComplement'); }
    catch { return false; }
  })();
  const HAS_OPTION_DISPLAY_TO_CLIENT = (() => {
    try { return database.prepare("PRAGMA table_info(options)").all().some((c) => c.name === 'displayToClient'); }
    catch { return false; }
  })();
  // Columns a devis row shares with a reservation row but never used to write
  // (specs/devis/devis-extras-parity-and-price-lock.md §3 rules 8-11). Probed once so a minimal test
  // schema silently drops what it doesn't have instead of throwing on the INSERT.
  const RESERVATION_COLUMNS = (() => {
    try { return new Set(database.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name)); }
    catch { return new Set(); }
  })();
  const hasReservationColumn = (name) => RESERVATION_COLUMNS.has(name);
  // The lines of a devis live in the `reservation_*` children, written by the same store as a
  // reservation's — the whole point of §4.1.
  const bookingLines = bookingLinesModel.buildModel(database);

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
      const row = database.prepare('SELECT depositEnabled FROM properties WHERE id = ?').get(Number(propertyId));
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
    const rows = database.prepare(`SELECT * FROM reservations WHERE kind = 'devis' AND convertedReservationId IS NULL
      AND COALESCE(devisStatus, 'draft') != 'converted'${byProperty ? ' AND propertyId = ?' : ''}`)
      .all(...(byProperty ? [Number(propertyId)] : []));
    const restored = [];
    for (const row of rows) {
      const property = database.prepare('SELECT id, depositPercent, balanceDaysBefore FROM properties WHERE id = ?').get(row.propertyId);
      if (!property) continue;
      const stampValidUntil = row.validUntil ? null : validUntilOf(row);
      const read = scheduleReadOf(row, property);
      const same = !stampValidUntil && row.depositAmount != null && row.balanceAmount != null
        && roundMoney(Number(row.depositAmount)) === read.depositAmount && (row.depositDueDate || null) === (read.depositDueDate || null)
        && roundMoney(Number(row.balanceAmount)) === read.balanceAmount && (row.balanceDueDate || null) === (read.balanceDueDate || null);
      if (same) continue;
      database.transaction(() => {
        const before = snapshotFromDb(row.id);
        database.prepare(`UPDATE reservations SET depositAmount = ?, depositDueDate = ?, balanceAmount = ?, balanceDueDate = ?,
          validUntil = COALESCE(validUntil, ?), updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'`)
          .run(read.depositAmount, read.depositDueDate || null, read.balanceAmount, read.balanceDueDate || null, stampValidUntil, row.id);
        addHistoryEntry(row.id, 'update', computeAuditChanges(before, snapshotFromDb(row.id)));
      })();
      retireStaleLinks(row.id);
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
    const row = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!row || isDirectLabel(row.platform)) return null;
    const open = !row.convertedReservationId && (row.devisStatus || 'draft') !== 'converted';
    const before = snapshotFromDb(row.id);
    let moved = false;
    database.transaction(() => {
      database.prepare("UPDATE reservations SET platform = 'direct', updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(row.id);
      const quote = open ? recomputeQuote(row.id) : null;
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
        database.prepare(`UPDATE reservations SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ? AND kind = 'devis'`)
          .run(...names.map((name) => columns[name]), row.id);
      }
      addHistoryEntry(row.id, 'update', computeAuditChanges(before, snapshotFromDb(row.id)));
    })();
    if (moved) retireStaleLinks(row.id);
    return { id: row.id, from: row.platform, repriced: moved };
  }

  /** Every devis not stored as direct, normalized (`normalizeChannelOf`). Run at every boot, before `restoreSinglePayments`. Returns the ids. */
  function normalizeLegacyChannels() {
    const rows = database.prepare("SELECT id FROM reservations WHERE kind = 'devis' AND LOWER(TRIM(COALESCE(platform, 'direct'))) NOT IN ('', 'direct')").all();
    return rows.map((row) => normalizeChannelOf(row.id)).filter(Boolean).map((done) => done.id);
  }

  // ---- enrich (full devis with lines, client, property, schedule) ----
  // specs/payments/quote-full-or-installments.md §4.3 — what the guest is offered to pay: the whole amount, or three installments. The facts
  // are read here (setting, channel, state, schedule); the rules are `quoteInstallmentOffer`'s.
  function paymentOfferOf(row, schedule, validUntil, today) {
    return buildPaymentOffer({
      enabled: areQuoteInstallmentsEnabled(database),
      direct: isDirectChannel(devisChannelOf(row.platform)),
      open: !row.convertedReservationId && (row.devisStatus || 'draft') !== 'converted',
      startDate: row.startDate,
      validUntil,
      today,
      totalAmount: roundMoney(Number(schedule.depositAmount || 0) + Number(schedule.balanceAmount || 0)),
      referenceNumber: referenceNumberOf({ devisNumber: row.devisNumber }),
    });
  }

  // Rule 8 of the spec (« devis re-priced ») — the offer last printed or sent is kept as the guest holds it: the conversion on a payment
  // reads the dates and amounts « as printed », and a re-priced devis is told apart from the quote the guest paid for.
  function recordOfferSnapshot(id) {
    const devis = findById(id);
    if (!devis) return null;
    const snapshot = { ...devis.paymentOffer, total: roundMoney(Number(devis.depositAmount || 0) + Number(devis.balanceAmount || 0)), printedAt: new Date().toISOString() };
    database.prepare("UPDATE reservations SET quoteOfferSnapshot = ? WHERE id = ? AND kind = 'devis'").run(JSON.stringify(snapshot), Number(id));
    return snapshot;
  }

  // A download of the PDF is not a sending: it only guarantees that the conversion has a printed offer to read.
  function ensureOfferSnapshot(id) {
    const row = database.prepare("SELECT quoteOfferSnapshot FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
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
      FROM reservation_options ro JOIN options o ON ro.optionId = o.id
      WHERE ro.reservationId = ?${HAS_OPTION_DISPLAY_TO_CLIENT ? ' AND COALESCE(o.displayToClient, 1) != 0' : ''}
    `).all(row.id);
    const customOptions = database.prepare(`
      SELECT rco.id as customOptionId, rco.description as title, rco.description, 1 as quantity,
        rco.amount as unitPrice, 1 as billedUnits, 'per_stay' as priceType,
        CASE WHEN COALESCE(rco.offered, 0) = 1 THEN 0 ELSE rco.amount END as totalPrice,
        rco.amount as originalTotalPrice, COALESCE(rco.offered, 0) as offered, ${HAS_CUSTOM_IN_COMPLEMENT ? 'COALESCE(rco.inComplement, 0)' : '0'} AS inComplement, 1 as isCustom
      FROM reservation_custom_options rco WHERE rco.reservationId = ?${notDepartureCharge(database, 'rco')} ORDER BY rco.sortOrder, rco.id
    `).all(row.id);
    const resources = database.prepare(`
      SELECT rr.*, r.name, r.priceType as resourcePriceType,
        COALESCE(NULLIF(rr.totalPrice, 0), NULLIF(round(COALESCE(rr.unitPrice, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2), 0),
          round(COALESCE(r.price, 0) * COALESCE(rr.billedUnits, rr.quantity, 0), 2)) as originalTotalPrice,
        rr.offered as offered
      FROM reservation_resources rr JOIN resources r ON rr.resourceId = r.id WHERE rr.reservationId = ?
    `).all(row.id);
    // The scheduled occurrences and the hourly sessions are stored as JSON strings; the fiche wants
    // arrays — same contract as `GET /reservations/:id`, so the shared hydrator can read either
    // payload (specs/devis/devis-extras-parity-and-price-lock.md §4.3).
    for (const opt of options) opt.cardOccurrences = parseJsonArray(opt.cardOccurrences);
    for (const resource of resources) resource.sessions = parseJsonArray(resource.sessions);
    // One catalogue read for the whole devis, rather than one per line.
    require('../../emails/utils/translationResolver').attachEnglishNames(database, { options, resources });
    const nights = database.prepare('SELECT * FROM reservation_nights WHERE reservationId = ? ORDER BY date').all(row.id);
    const client = database.prepare('SELECT * FROM clients WHERE id = ?').get(row.clientId);
    const property = database.prepare('SELECT id, name, defaultCheckIn AS checkInTime, defaultCheckOut AS checkOutTime, defaultCautionAmount, depositPercent, balanceDaysBefore FROM properties WHERE id = ?').get(row.propertyId);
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

  // ---- audit / history ----
  function normalizeDevisHistoryValue(value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value === 'number') return roundMoneyStrict(value);
    return value;
  }

  function snapshotFromDb(devisId) {
    const row = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(devisId);
    if (!row) return null;
    return {
      propertyId: Number(row.propertyId), clientId: Number(row.clientId),
      startDate: row.startDate || null, endDate: row.endDate || null,
      adults: Number(row.adults || 0), children: Number(row.children || 0), teens: Number(row.teens || 0), babies: Number(row.babies || 0),
      singleBeds: row.singleBeds === null ? null : Number(row.singleBeds),
      doubleBeds: row.doubleBeds === null ? null : Number(row.doubleBeds),
      babyBeds: row.babyBeds === null ? null : Number(row.babyBeds),
      checkInTime: row.checkInTime || null, checkOutTime: row.checkOutTime || null, platform: row.platform || null,
      totalPrice: Number(row.totalPrice || 0), customPrice: row.customPrice == null ? null : Number(row.customPrice),
      touristTaxRate: Number(row.touristTaxRate || 0), touristTaxTotal: Number(row.touristTaxTotal || 0),
      discountPercent: Number(row.discountPercent || 0), stayDiscount: stayDiscountHistoryText(stayDiscountOf(row)),
      finalPrice: Number(row.finalPrice || 0),
      depositAmount: Number(row.depositAmount || 0), depositDueDate: row.depositDueDate || null,
      balanceAmount: Number(row.balanceAmount || 0), balanceDueDate: row.balanceDueDate || null,
      status: row.devisStatus || null, notes: row.notes || null,
    };
  }

  function snapshotFromPayload(payload, quote) {
    return {
      propertyId: Number(payload.propertyId), clientId: Number(payload.clientId),
      startDate: payload.startDate || null, endDate: payload.endDate || null,
      adults: Number(payload.adults || 0), children: Number(payload.children || 0), teens: Number(payload.teens || 0), babies: Number(payload.babies || 0),
      singleBeds: payload.singleBeds === null || payload.singleBeds === undefined || payload.singleBeds === '' ? null : Number(payload.singleBeds),
      doubleBeds: payload.doubleBeds === null || payload.doubleBeds === undefined || payload.doubleBeds === '' ? null : Number(payload.doubleBeds),
      babyBeds: payload.babyBeds === null || payload.babyBeds === undefined || payload.babyBeds === '' ? null : Number(payload.babyBeds),
      checkInTime: payload.checkInTime || null, checkOutTime: payload.checkOutTime || null, platform: payload.platform || null,
      totalPrice: quote.totalPrice == null ? null : Number(quote.totalPrice),
      customPrice: payload.customPrice === undefined || payload.customPrice === null || payload.customPrice === '' ? null : Number(payload.customPrice),
      touristTaxRate: Number(quote.touristTaxRate || 0), touristTaxTotal: Number(quote.touristTaxTotal || 0),
      discountPercent: Number(payload.discountPercent || 0),
      stayDiscount: stayDiscountHistoryText(quote.stayDiscount),
      finalPrice: quote.finalPrice == null ? null : Number(quote.finalPrice),
      depositAmount: Number(quote.depositAmount || 0), depositDueDate: quote.depositDueDate || payload.depositDueDate || null,
      balanceAmount: Number(quote.balanceAmount || 0), balanceDueDate: quote.balanceDueDate || payload.balanceDueDate || null,
      status: payload.status || null, notes: capitalizeFirst(payload.notes) || null,
    };
  }

  function computeAuditChanges(beforeSnapshot, afterSnapshot) {
    const changes = [];
    Object.keys(DEVIS_HISTORY_FIELD_LABELS).forEach((key) => {
      const before = normalizeDevisHistoryValue(beforeSnapshot?.[key]);
      const after = normalizeDevisHistoryValue(afterSnapshot?.[key]);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        changes.push({ field: key, label: DEVIS_HISTORY_FIELD_LABELS[key] || key, from: before, to: after });
      }
    });
    return changes;
  }

  function addHistoryEntry(devisId, eventType, changes) {
    database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
      .run(devisId, eventType, JSON.stringify(changes || []));
  }

  // ---- quote building (shared by create/update) ----
  // `existing` is the stored devis row when updating, null on create. A stored devis that has NOT
  // expired keeps the prices it was issued at — same lock, same engine inputs as a saved reservation
  // (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13). An expired one — or one the operator
  // explicitly refreshed via « Actualiser les tarifs » — is re-quoted at today's tariffs (rule 14).
  function resolveLockedPricing(body, existing) {
    if (!existing || !existing.id) return {};
    if (body.refreshPricingToCurrent) return {};
    if (isDevisExpired(existing.validUntil, todayIso())) return {};
    // Changing the logement or the stay range invalidates the snapshot: those lines priced something
    // else. Mirrors `isExistingReservationPricingLocked` on the fiche.
    // A composed stay (privatization rule 17bis) is filed under its lead property, which the largest occupied one decides: only its dates are its placement.
    const samePlacement = (composes(db, existing.id) || Number(body.propertyId || existing.propertyId) === Number(existing.propertyId))
      && (body.startDate || existing.startDate) === existing.startDate
      && (body.endDate || existing.endDate) === existing.endDate;
    if (!samePlacement) return {};
    return bookingLines.getPricingSnapshot(Number(existing.id));
  }

  function computeQuote(body, existing, property) {
    // Read autoOptionType + autoEnabled so we drop ONLY engine-managed auto-options (the engine
    // re-adds those from the chosen check-in/out times). Options that merely carry an autoOptionType
    // label but are NOT auto-enabled — breakfast, bed/bathroom linen offered as normal add-ons, incl.
    // property option defaults — must be honoured when explicitly selected. Previously the blanket
    // `?.autoOptionType` filter dropped them, so site visitors lost them on the devis
    // (specs/site/site-booking-notifications.md §1). `SELECT *` stays resilient to partial/test schemas
    // that lack the autoEnabled column (→ undefined → treated as not engine-managed → kept).
    const optionMetaById = new Map(
      database.prepare('SELECT * FROM options').all().map((opt) => [Number(opt.id), opt])
    );
    const isEngineManagedAuto = (optionId) => {
      const meta = optionMetaById.get(Number(optionId));
      return Boolean(meta && meta.autoOptionType && Number(meta.autoEnabled || 0) === 1);
    };
    // `cardOccurrences` and `sessions` are what the fiche schedules — the checked mornings of a
    // planning-card option, the booked hours of an hourly resource. Dropping them here is what used
    // to make the engine treat those lines as « not taken » and return nothing at all, so the option
    // and its price vanished from the devis (specs/devis/devis-extras-parity-and-price-lock.md §1 root
    // cause 2). They are forwarded verbatim, exactly like the reservation controller does.
    // On a devis an unflagged line stays OUT of the Complément — whatever the platform. A quote shows
    // the guest one total, not a payment plan, so the engine's « non-direct platform ⇒ everything in
    // Complément » default (specs/sas/force-extras-complement-on-platform.md §3) is neutralised by pinning
    // 0; an explicit operator flag still wins and is carried into the reservation at conversion
    // (specs/devis/devis-extras-parity-and-price-lock.md §3 rules 17-18).
    const routing = (value) => (value != null ? value : 0);
    const selectedOptions = (body.selectedOptions || []).map((o) => ({
      optionId: Number(o.optionId), quantity: Number(o.quantity || 1),
      unitPrice: o.unitPrice != null ? Number(o.unitPrice) : undefined,
      // The property a line of a composed stay is sold on (specs/reservations/multi-property-stays.md rule 15).
      ...(o.propertyId != null && o.propertyId !== '' ? { propertyId: Number(o.propertyId) } : {}),
      // A line sold for the whole stay (specs/reservations/composed-stay-shared-options.md rule 3).
      ...(o.stayWide ? { stayWide: true } : {}),
      ...(o.cardOccurrences !== undefined ? { cardOccurrences: o.cardOccurrences } : {}),
      // Served persons of a card option (specs/options/card-option-served-persons.md §3.2 rule 10): same
      // reason as the moments — dropping it would re-bill the whole party on every recompute.
      ...(o.cardPersons !== undefined ? { cardPersons: o.cardPersons } : {}),
      ...(o.cardNights !== undefined ? { cardNights: o.cardNights } : {}),
      ...(o.countFollowsParty !== undefined ? { countFollowsParty: o.countFollowsParty } : {}),
      inComplement: routing(o.inComplement),
    })).filter((line) => !isEngineManagedAuto(line.optionId));
    // Rule 94 (loop t15 S15-3) — a repeated free label is numbered on the devis as on a stay (« Ménage (2) »), so the devis, its PDF and the
    // stay it converts into each carry lines of their own (a line's discount, payment and removal stay its own).
    const customOptions = numberRepeatedCustomLines((body.customOptions || []).map((line, index) => ({
      customKey: String(line.customKey || `custom_${index + 1}`),
      description: String(line.description || '').trim(),
      amount: Number(line.amount || 0), offered: Boolean(line.offered),
      inComplement: routing(line.inComplement),
    })).filter(isPricedCustomLine));
    const selectedResources = (body.selectedResources || []).map((r) => ({
      resourceId: Number(r.resourceId), quantity: Number(r.quantity || 1),
      unitPrice: r.unitPrice != null ? Number(r.unitPrice) : undefined, offered: Boolean(r.offered),
      ...(Array.isArray(r.sessions) ? { sessions: r.sessions } : {}),
      inComplement: routing(r.inComplement),
    }));
    const payloadResourceLines = (body.selectedResources || []).map((r) => ({
      resourceId: Number(r.resourceId), quantity: Number(r.quantity || 1),
      unitPrice: r.unitPrice != null ? Number(r.unitPrice) : undefined,
      billedUnits: r.billedUnits != null ? Number(r.billedUnits) : Number(r.quantity || 1),
      priceType: r.priceType || 'per_stay', totalPrice: Number(r.totalPrice || 0), offered: Boolean(r.offered),
    })).filter((line) => Number(line.totalPrice || 0) === 0 && Number(line.unitPrice || 0) > 0);
    // The stored snapshot wins when the devis is still valid; otherwise the payload's own
    // zero-priced resource lines keep their historic role (a caller-supplied unit price).
    const locked = resolveLockedPricing(body, existing);
    const lockedResourceLines = locked.lockedResourceLines || payloadResourceLines;

    const engineInput = {
      db: database,
      propertyId: Number(body.propertyId || existing?.propertyId),
      startDate: body.startDate || existing?.startDate,
      endDate: body.endDate || existing?.endDate,
      checkInTime: body.checkInTime || existing?.checkInTime || property.defaultCheckIn || '15:00',
      checkOutTime: body.checkOutTime || existing?.checkOutTime || property.defaultCheckOut || '10:00',
      adults: Number(body.adults ?? existing?.adults ?? 1),
      children: Number(body.children ?? existing?.children ?? 0),
      teens: Number(body.teens ?? existing?.teens ?? 0),
      babies: Number(body.babies ?? existing?.babies ?? 0),
      // specs/options/baby-bed-supplement.md — the cots drive their own derived line. `bookingId` is the
      // devis being edited (absent on creation), so a quote sent before the supplement existed keeps
      // the total the guest was shown.
      babyBeds: Number(body.babyBeds ?? existing?.babyBeds ?? 0),
      bookingId: existing?.id != null ? Number(existing.id) : undefined,
      discountPercent: Number(body.discountPercent ?? existing?.discountPercent ?? 0),
      // Devis-discount-line rules 1, 12 — the body's own stay discount, or the stored one when the body does not speak of it.
      stayDiscount: stayDiscountOf(hasStayDiscountFields(body) ? body : existing),
      selectedOptions, customOptions, selectedResources,
      extraGuestSurchargeOffered: Boolean(body.extraGuestSurchargeOffered),
      customPrice: body.customPrice != null && body.customPrice !== '' ? Number(body.customPrice) : undefined,
      offeredOptionIds: body.offeredOptionIds, lockedResourceLines,
      // A stay a plugin composes (rule 13): the composition the body carries, or the stored one named by `bookingId`.
      stayComposition: body.stayComposition,
      lockedOptionLines: locked.lockedOptionLines,
      lockedNightlyBreakdown: locked.lockedNightlyBreakdown,
      // The tariff the devis was quoted under (tariff-recipes rule 12bis) — replayed while the quote
      // holds, dropped once it expires so the new recipe applies.
      lockedTariff: locked.lockedTariff,
      platform: body.platform || existing?.platform,
      touristTaxInComplement: body.touristTaxInComplement,
      // Public/site devis: bill planning-card options by quantity (unschedulable on the site) —
      // specs/site/public-planning-options.md. Admin devis leave this falsy (occurrence-based).
      planningCardAsQuantity: Boolean(body.planningCardAsQuantity),
      // specs/payments/payment-schedule-and-cancellation.md §3.1 — a quote's acompte is due by its validity
      // date; its solde stays stay-relative, clamped to the day the quote was issued.
      kind: 'devis',
      // A creation has no stored validity date yet — `create` computes it only after this call — so it
      // is derived here with the same rule. Without it the engine falls back to the clamped derivation
      // and a last-minute quote comes out due on its issue day while the document says it stands until
      // its validity date (specs/payments/deposit-blocks-the-dates.md rule 7).
      validUntil: body.validUntil || validUntilOf(existing, { startDate: body.startDate }),
      // A devis being CREATED has no `createdAt` yet, but it is being booked today — and the engine has
      // no clock. Passing null used to persist a schedule computed as if the booking day were unknown:
      // a solde deadline free to land in the past, and (specs/payments/deposit-blocks-the-dates.md rule 5) an
      // acompte on a stay too close to collect one, contradicting the fiche's own live recompute.
      bookingDate: existing?.createdAt || getTodayIsoDate(),
      // specs/payments/quote-full-or-installments.md rule 4 — a devis owes its single payment « never before today ».
      today: getTodayIsoDate(),
    };
    // specs/plugins/plugins-phase-3b-neat.md rule 5 — while no plugin offers the insurance, a devis keeps the
    // line it carries exactly as quoted, even past its validity, and cannot gain one.
    const gate = insuranceOffer.gateSelection({
      db: database, bookingId: existing?.id, selectedOptions: engineInput.selectedOptions, lockedOptionLines: engineInput.lockedOptionLines,
    });
    if (gate.error) return { error: gate.error.error, status: gate.error.status, code: gate.error.code };
    engineInput.selectedOptions = gate.selectedOptions;
    engineInput.lockedOptionLines = gate.lockedOptionLines;
    // « Offert » stays the stored one too (phase 3b rule 5).
    engineInput.offeredOptionIds = insuranceOffer.freezeOffered(engineInput.offeredOptionIds, gate);
    // The same for a resource sold by the hour while no plugin offers it (phase 3c rule 18).
    const resources = resourceOffer.gateResources({
      db: database, bookingId: existing?.id, selectedResources: engineInput.selectedResources, lockedResourceLines: engineInput.lockedResourceLines,
    });
    if (resources.error) return { error: resources.error.error, status: resources.error.status, code: resources.error.code };
    engineInput.selectedResources = resources.selectedResources;
    engineInput.lockedResourceLines = resources.lockedResourceLines;
    const quote = calculateReservationQuote(engineInput);
    // The insurance price a plugin sets (specs/plugins/plugins-phase-3b-neat.md rule 2): cache only — the
    // previews (public /quote, fiche calculate-price) warm it, so the devis bills what they announced.
    return quotePostProcessors.applySync({ engineInput, quote, calculate: calculateReservationQuote });
  }

  // ---- replay the quote of a PERSISTED devis (specs/devis/devis-pdf-total-parity.md §3.1) ----
  // The engine input rebuilt from the stored devis graph, in the exact shape `create`/`update` send.
  // Every field matters: dropping `offeredOptionIds` re-bills an offered option AND loses the
  // `includedInRate` deduction on the tourist-tax base — which is how the PDF used to print a total
  // 60 € above its own lines (§1). Routed through `computeQuote`, so the price lock and the
  // engine-managed auto-option filtering come for free.
  function engineInputFromPersistedDevis(full) {
    const lines = full.options || [];
    const catalogLines = lines.filter((line) => !line.isCustom);
    return {
      propertyId: full.propertyId,
      startDate: full.startDate, endDate: full.endDate,
      checkInTime: full.checkInTime, checkOutTime: full.checkOutTime,
      adults: full.adults, children: full.children, teens: full.teens, babies: full.babies,
      discountPercent: full.discountPercent,
      stayDiscountMode: full.stayDiscountMode, stayDiscountValue: full.stayDiscountValue, stayDiscountLabel: full.stayDiscountLabel,
      customPrice: full.customPrice != null && full.customPrice !== '' ? Number(full.customPrice) : undefined,
      selectedOptions: catalogLines.map((line) => ({
        optionId: Number(line.optionId), quantity: Number(line.quantity || 1),
        unitPrice: line.unitPrice != null ? Number(line.unitPrice) : undefined,
        cardOccurrences: line.cardOccurrences, cardPersons: line.cardPersons, cardNights: line.cardNights, countFollowsParty: line.countFollowsParty,
        inComplement: line.inComplement,
      })),
      customOptions: lines.filter((line) => line.isCustom).map((line) => ({
        customKey: String(line.customOptionId || line.title || ''),
        description: line.description || line.title || '',
        // `totalPrice` is zeroed on an offered line — the engine wants the real amount + the flag.
        amount: Number(line.originalTotalPrice ?? line.unitPrice ?? 0),
        offered: Boolean(line.offered), inComplement: line.inComplement,
      })),
      selectedResources: (full.resources || []).map((line) => ({
        resourceId: Number(line.resourceId), quantity: Number(line.quantity || 1),
        unitPrice: line.unitPrice != null ? Number(line.unitPrice) : undefined,
        offered: Boolean(line.offered), sessions: line.sessions, inComplement: line.inComplement,
      })),
      offeredOptionIds: catalogLines
        .filter((line) => Number(line.offered || 0) === 1)
        .map((line) => Number(line.optionId)),
      extraGuestSurchargeOffered: Boolean(full.extraGuestSurchargeOffered),
      touristTaxInComplement: full.touristTaxInComplement,
      platform: devisChannelOf(full.platform),
      // A public (site) devis bills planning-card options by quantity — replay it or the lines drift.
      planningCardAsQuantity: full.requestOrigin === 'public',
    };
  }

  // The quote a persisted devis is worth today, replayed from its own sold state. THE way to re-run
  // the engine on a stored devis: any other caller rebuilding its own input drifts from what the
  // fiche shows. Returns null when the devis (or its property) is gone or the engine refuses — the
  // caller then falls back to the stored row rather than serving a half-computed quote.
  function recomputeQuote(id) {
    const existing = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!existing) return null;
    const property = database.prepare('SELECT * FROM properties WHERE id = ?').get(Number(existing.propertyId));
    if (!property) return null;
    try {
      const quote = computeQuote(engineInputFromPersistedDevis(enrichDevis(existing)), existing, property);
      return quote && quote.error ? null : quote;
    } catch { return null; }
  }

  // ---- re-issue an expired quote (specs/design-system/ui-review-2026-10-19-operations.md rule 20) ----
  // The save a « prolonger » performs: the stored quote, as it stands, re-priced at today's tariffs
  // with a validity window opened today. Built from the stored row so a preview and the save it
  // announces run the very same computation.
  function extensionPayload(existing) {
    const full = enrichDevis(existing);
    const today = todayIso();
    return {
      ...engineInputFromPersistedDevis(full),
      clientId: existing.clientId,
      status: existing.devisStatus,
      singleBeds: existing.singleBeds, doubleBeds: existing.doubleBeds, babyBeds: existing.babyBeds,
      cautionAmount: existing.cautionAmount,
      notes: existing.notes,
      pdfLanguage: existing.pdfLanguage,
      breakfastTime: existing.breakfastTime,
      validUntil: computeValidUntil({
        createdAtIsoDate: today, startDateIso: existing.startDate, quoteValidityDays: readQuoteValidityDays(),
      }),
    };
  }

  // The schedule lines a quote's figures read as: acompte then solde, or the single payment.
  function scheduleLines({ depositAmount, depositDueDate, balanceAmount, balanceDueDate, platform }) {
    const lines = [];
    if (Number(depositAmount) > 0) lines.push({ label: 'Acompte', amount: roundMoney(depositAmount), dueDate: depositDueDate || null });
    if (Number(balanceAmount) > 0) {
      const single = Number(depositAmount) <= 0 && isDirectChannel(devisChannelOf(platform));
      lines.push({ label: single ? 'Paiement intégral' : 'Solde', amount: roundMoney(balanceAmount), dueDate: balanceDueDate || null });
    }
    return lines;
  }

  function loadExtendable(id) {
    const existing = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    // specs/tech/reservations-backend-mvc.md rule 13 — an extension enters no date: the horizon holds none of them.
    const datesRefusal = stayDatesRefusal(existing.startDate, existing.endDate, { stored: existing });
    if (datesRefusal) return datesRefusal;
    if (!isDevisExtendable(existing, todayIso())) {
      return existing.devisStatus === 'converted'
        ? { error: 'Devis converti en réservation : sa validité ne se prolonge pas.', status: 409, code: 'DEVIS_CONVERTED' }
        : { error: 'Ce devis ne se prolonge pas : il est encore valable, ou déjà accepté.', status: 409, code: 'DEVIS_NOT_EXTENDABLE' };
    }
    return { existing };
  }

  // What « prolonger » would change, computed exactly as `extend` will, nothing written.
  function previewExtension(id) {
    const loaded = loadExtendable(id);
    if (loaded.error) return loaded;
    const { existing } = loaded;
    const property = database.prepare('SELECT * FROM properties WHERE id = ?').get(Number(existing.propertyId));
    if (!property) return { error: 'Logement introuvable', status: 404 };
    const payload = extensionPayload(existing);
    const quote = computeQuote(payload, existing, property);
    if (quote.error) return { error: quote.error, status: quote.status || 400, code: quote.code };
    const current = enrichDevis(existing);
    return {
      ok: true,
      data: {
        validUntil: payload.validUntil,
        current: {
          validUntil: current.validUntil,
          totalTtc: roundMoney(Number(existing.finalPrice || 0) + Number(existing.touristTaxTotal || 0)),
          schedule: scheduleLines({ ...current, platform: devisChannelOf(existing.platform) }),
        },
        next: {
          totalTtc: roundMoney(Number(quote.finalPrice || 0) + Number(quote.touristTaxTotal || 0)),
          schedule: scheduleLines({ ...quote, platform: devisChannelOf(existing.platform) }),
        },
      },
    };
  }

  function extend(id) {
    const loaded = loadExtendable(id);
    if (loaded.error) return loaded;
    return update(id, extensionPayload(loaded.existing));
  }

  // ---- persist lines (shared by create/update) — into the reservation_* children ----
  // Same store as a reservation's, so a devis line keeps everything a reservation line keeps:
  // scheduled occurrences, hourly sessions, Complément routing (§4.1). Amounts are rounded here,
  // where the engine's raw figures enter storage.
  function persistLines(devisId, quote) {
    const optionLines = (quote.optionLines || []).map((line) => ({
      ...line,
      quantity: Number(line.quantity || 1),
      unitPrice: roundMoney(line.unitPrice),
      billedUnits: roundMoney(line.billedUnits || 0),
      totalPrice: roundMoney(line.totalPrice),
      originalTotalPrice: roundMoney(line.originalTotalPrice || line.totalPrice || 0),
    }));
    bookingLines.replaceOptions(devisId, optionLines);
    bookingLines.replaceCustomOptions(devisId, optionLines);
    bookingLines.replaceResources(devisId, (quote.resourceLines || []).map((line) => ({
      ...line,
      quantity: Number(line.quantity || 1),
      unitPrice: roundMoney(line.unitPrice),
      billedUnits: roundMoney(line.billedUnits || 0),
      totalPrice: roundMoney(line.totalPrice),
    })));
    bookingLines.replaceNights(devisId, (quote.nightlyBreakdown || []).map((night) => ({
      ...night,
      price: roundMoney(night.price),
    })));
  }

  // specs/payments/payment-link-lifecycle.md rule 46 (decided 2026-10-30, §9 Q13) — a devis is never written on nights a
  // stay holds (an acompte paid, a platform's stay): 409 DATES_HELD with the stays that block, ConflictList-shaped.
  function heldDatesRefusal({ propertyId, startDate, endDate, excludeIds = [] }) {
    const { heldOverlaps, stayRefs } = require('../../reservations/utils/datesTaken');
    const holders = heldOverlaps(database, { propertyId, startDate, endDate, excludeIds });
    if (holders.length === 0) return null;
    return {
      error: 'Dates déjà réservées : devis non enregistré.', status: 409, code: 'DATES_HELD',
      stays: stayRefs(database, holders, String(startDate).slice(0, 4)),
    };
  }

  // specs/payments/payment-link-lifecycle.md rule 55 (audit R10-1, decided 2026-10-31) — a devis is never written on nights a
  // closure covers: its link could be paid there and confirm the guest on closed nights. The closure to open rides
  // the refusal, ConflictList-shaped. A minimal schema without closures has none.
  function closedDatesRefusal({ propertyId, startDate, endDate }) {
    if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'establishment_closures'").get()) return null;
    const closure = require('../../calendar/models/establishmentClosuresModel').create(database).findCoveringClosure(propertyId, startDate, endDate);
    if (!closure) return null;
    const { shortDate } = require('../../reservations/utils/reservationLedger');
    const year = String(startDate).slice(0, 4);
    return {
      error: 'Logement fermé sur ces dates : devis non enregistré.', status: 409, code: 'CLOSED_DATES',
      closures: [{
        id: Number(closure.id),
        label: [closure.label, `${shortDate(closure.startDate, year)} → ${shortDate(closure.endDate, year)}`].filter(Boolean).join(' · '),
        url: '/establishment-closures',
      }],
    };
  }

  // Domain-privatization rule 10 — a composed devis is judged on EVERY property of its composition (a privatization incl. « Bloqué seulement », the chosen ones of a multi
  // stay), not on the lead alone: the guards above run once per property, the first refusal answers. A plain devis is its one property.
  const propertyIdsOfStay = (body, existing, range) => staySeams.propertyIdsOf(body, existing) || [Number(range.propertyId)];
  const everyProperty = (ids, guard, range, extra = {}) => {
    for (const propertyId of ids) {
      const refused = guard({ ...range, ...extra, propertyId });
      if (refused) return refused;
    }
    return null;
  };

  // Rule 48 — a devis whose nights another stay took since stays as it is, marked « Dates prises ».
  const withDatesTaken = (row) => (row ? { ...row, datesTaken: require('../../reservations/utils/datesTaken').datesTakenMarker(database, row) } : row);

  // ---- public API ----
  function list({ propertyId, status, from, to, requestOrigin } = {}) {
    let sql = `
      SELECT d.*, d.devisStatus AS status, c.firstName, c.lastName, p.name as propertyName
      FROM reservations d
      LEFT JOIN clients c ON d.clientId = c.id
      LEFT JOIN properties p ON d.propertyId = p.id
      WHERE d.kind = 'devis'`;
    const params = [];
    if (propertyId) { sql += ' AND d.propertyId = ?'; params.push(Number(propertyId)); }
    if (status) { sql += ' AND d.devisStatus = ?'; params.push(status); }
    if (from) { sql += ' AND d.endDate >= ?'; params.push(from); }
    if (to) { sql += ' AND d.startDate <= ?'; params.push(to); }
    // Origin filter (specs/site/public-api.md follow-up): 'public' = booking requests submitted via the
    // WordPress public API; 'internal' = everything else (NULL requestOrigin). Only applied when set.
    if (requestOrigin === 'public') { sql += " AND d.requestOrigin = 'public'"; }
    else if (requestOrigin === 'internal') { sql += " AND (d.requestOrigin IS NULL OR d.requestOrigin != 'public')"; }
    sql += ' ORDER BY d.createdAt DESC';
    // specs/design-system/ui-review-2026-10-19-operations.md rules 5, 9, 21 — total, origin and validity shaped for
    // the list.
    const today = todayIso();
    const listed = database.prepare(sql).all(...params).map((row) => ({
      ...devisListRow(row, today), createdAtParis: parisLocalIso(row.createdAt), vatRegimeKind: vatRegimeModel.forRow(database, row).regime,
      datesTaken: require('../../reservations/utils/datesTaken').datesTakenMarker(database, row),
    }));
    // Rule 12 (a): the « TTC » wording stays while one quote of the list is under VAT — decided here, not in the page.
    const showTtc = listed.length === 0 || listed.some((row) => row.vatRegimeKind === 'subject');
    // specs/reservations/domain-privatization.md rule 23 — a privatization lists « Domaine entier » as its property.
    return withComposedPropertyLabel(database, listed).map((row) => ({ ...row, vatShowTtc: showTtc }));
  }

  function findById(id) {
    const row = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    return row ? withDatesTaken(enrichDevis(row)) : null;
  }

  function storedVersion(id) {
    const row = database.prepare("SELECT updatedAt FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    return row ? row.updatedAt : null;
  }

  function getHistory(id) {
    const devis = database.prepare("SELECT id FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!devis) return null;
    const names = buildHistoryNameContext(database);
    return database.prepare('SELECT id, eventType, changedFields, createdAt FROM reservation_history WHERE reservationId = ? ORDER BY createdAt DESC').all(Number(id))
      .map((row) => {
        let stored = [];
        try { stored = JSON.parse(row.changedFields || '[]'); } catch { stored = []; }
        const { changes, derived } = buildHistoryRows(stored, names);
        return { id: row.id, eventType: row.eventType, createdAt: row.createdAt, changes, derived };
      });
  }

  function updateStatus(id, status) {
    const existing = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const allowed = new Set(['draft', 'sent', 'accepted']);
    const next = typeof status === 'string' ? status.trim() : '';
    if (!allowed.has(next)) return { error: 'Statut invalide', status: 400 };
    if (existing.devisStatus === 'converted') return { error: 'Un devis converti ne peut plus changer de statut', status: 400 };

    const before = snapshotFromDb(Number(id));
    before.status = existing.devisStatus;
    database.prepare("UPDATE reservations SET devisStatus = ?, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(next, Number(id));
    // Re-sending is what the « modifiée après envoi » flag asks for (rule 14): a status set by the
    // operator closes it, like a save.
    if (hasReservationColumn('publicUpdatedAfterSendAt')) {
      database.prepare("UPDATE reservations SET publicUpdatedAfterSendAt = NULL WHERE id = ? AND kind = 'devis'").run(Number(id));
    }
    // The operator marking a devis « sent » is the sending the guest's offer is frozen at.
    if (next === 'sent' && hasReservationColumn('quoteOfferSnapshot')) recordOfferSnapshot(id);
    const after = snapshotFromDb(Number(id));
    const changes = computeAuditChanges(before, after);
    if (changes.length > 0) addHistoryEntry(Number(id), 'update', changes);
    return { ok: true, data: findById(id) };
  }

  function defaultPortionQuantity(database, payload, optionId) {
    const option = database.prepare('SELECT * FROM options WHERE id = ?').get(Number(optionId));
    if (!isPerPersonCardOption(option)) return 1;
    return Math.max(1, Number(payload.adults || 1) + Number(payload.children || 0) + Number(payload.teens || 0));
  }

  // specs/options/non-card-option-served-persons.md rule 22 — a typed count that no longer matches the party or
  // the stay asks the operator, on a devis like on a reservation.
  function staleTypedCounts(payload, quote, stored) {
    if (payload.forceTypedCounts) return null;
    const alerts = typedCountAlerts({
      quoteLines: quote.optionLines,
      requestLines: payload.selectedOptions,
      persons: partyOf(payload),
      nights: Number(quote.nights) || 0,
      storedPersons: stored ? partyOf(stored) : null,
      storedNights: stored ? nightsOf(stored) : null,
    });
    if (alerts.length === 0) return null;
    const { error, code, lines } = typedCountsErrorPayload(alerts);
    return { error, code, lines, status: 409 };
  }

  // The payload a new devis is priced from: the property's default options merged in, the insurance
  // dropped unless asked for. Shared by `create` and `updateFromPublicRequest`, so a website request
  // updated in place is priced exactly as its creation was (specs/site/public-request-abuse-and-grouping.md
  // rule 13).
  function withCreationDefaults(payload) {
    // Multi-property-stays rule 17 — a composed stay merges no default of its lead property: its option groups are per property, built from the composition's answer.
    if (payload.stayComposition) return payload;
    // Server-side enforcement of property option defaults (specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.3
    // rules 11–13). Idempotent: if the client already shipped the default optionId we leave it alone.
    const defaultsModel = propertyOptionDefaultsModel.buildModel(database);
    const mergedDefaults = mergePropertyDefaultsIntoPayload(
      payload,
      Number(payload.propertyId),
      defaultsModel,
      // Public/site devis only: a per-person card default counts one portion per guest
      // (specs/site/site-meal-portions.md rule 5). Admin devis keep the plain quantity 1.
      payload.planningCardAsQuantity
        ? { quantityFor: (optionId) => defaultPortionQuantity(database, payload, optionId) }
        : {},
    );
    // A property default never adds the insurance while it is not offered (phase 3b rule 5); a payload
    // that asks for it keeps it, and the gate refuses it.
    const insuranceId = insuranceOffer.insuranceOptionId(database);
    const askedInsurance = (payload.selectedOptions || []).some((o) => Number(o.optionId) === insuranceId);
    return askedInsurance ? mergedDefaults : {
      ...mergedDefaults, selectedOptions: insuranceOffer.dropInsurance(database, mergedDefaults.selectedOptions),
    };
  }

  // specs/tech/reservations-backend-mvc.md rule 13 (reading of 2026-11-02) — the API's `validUntil` override is a real
  // day inside the date window; the stored value is kept as it is.
  function validUntilRefusal(value, stored) {
    if (value === undefined || value === null || value === '') return null;
    const error = entryDateMessage(value, { stored });
    return error ? { error, status: 400, code: 'INVALID_STAY_DATES', field: 'validUntil' } : null;
  }

  function create(rawPayload) {
    // specs/reservations/domain-privatization.md rules 3, 5-8 — a body that composes a stay is normalized and judged by its plugin before anything reads it.
    const judged = staySeams.judge(rawPayload, null);
    if (judged.refusal) return judged.refusal;
    const payload = judged.body;
    const channelRefusal = devisChannelRefusal(payload);
    if (channelRefusal) return channelRefusal;
    if (!payload.propertyId || !payload.clientId || !payload.startDate || !payload.endDate) {
      return { error: 'propertyId, clientId, startDate et endDate sont requis', status: 400 };
    }
    // specs/tech/reservations-backend-mvc.md rule 15 — the numbers of the lines and the party, before anything reads them.
    const inputRefusal = lineInputRefusal(payload);
    if (inputRefusal) return { ...inputRefusal, status: 400 };
    // specs/tech/reservations-backend-mvc.md rule 11 — sound dates before any pricing or availability check.
    const datesRefusal = stayDatesRefusal(payload.startDate, payload.endDate);
    if (datesRefusal) return datesRefusal;
    const itemsRefusal = stayItemDatesRefusal({
      options: payload.selectedOptions, resources: payload.selectedResources, startDate: payload.startDate, endDate: payload.endDate,
    });
    if (itemsRefusal) return itemsRefusal;
    const noSessions = placedSessionsRefusal(payload.selectedResources);
    if (noSessions) return noSessions;
    const validityRefusal = validUntilRefusal(payload.validUntil);
    if (validityRefusal) return validityRefusal;
    const property = database.prepare('SELECT * FROM properties WHERE id = ?').get(Number(payload.propertyId));
    if (!property) return { error: 'Logement introuvable', status: 404 };

    const range = { propertyId: payload.propertyId, startDate: payload.startDate, endDate: payload.endDate };
    const stayIds = propertyIdsOfStay(payload, null, range);
    const refused = everyProperty(stayIds, closedDatesRefusal, range) || everyProperty(stayIds, heldDatesRefusal, range);
    if (refused) return refused;

    const payloadWithDefaults = withCreationDefaults(payload);

    const quote = computeQuote(payloadWithDefaults, null, property);
    if (quote.code === insuranceOffer.NOT_OFFERED.code || quote.code === resourceOffer.NOT_OFFERED.code) return { error: quote.error, status: quote.status, code: quote.code };
    const createDiscountRefusal = stayDiscountRefusal(quote);
    if (createDiscountRefusal) return createDiscountRefusal;
    const createAlert = staleTypedCounts(payloadWithDefaults, quote, null);
    if (createAlert) return createAlert;
    const devisNumber = database.generateDevisNumber();

    // §3.1 + §3.2 — bind `createdAt` + `validUntil` explicitly. `validUntil` =
    // MIN(createdAt + quoteValidityDays, startDate - 2 days). The operator's optional
    // `payload.validUntil` override wins (rare; the form doesn't expose it today).
    const createdAt = sqliteNow();
    const createdAtDate = todayIso();
    const quoteValidityDays = readQuoteValidityDays();
    const validUntil = payload.validUntil
      || computeValidUntil({ createdAtIsoDate: createdAtDate, startDateIso: payloadWithDefaults.startDate, quoteValidityDays })
      || null;

    const tx = database.transaction(() => {
      // Bilingual PDF (specs/devis/devis-english-language.md §3 rule 1): default 'fr', accept 'en'.
      const insertedPdfLanguage = ['fr', 'en'].includes(String(payloadWithDefaults.pdfLanguage || '').toLowerCase())
        ? String(payloadWithDefaults.pdfLanguage).toLowerCase() : 'fr';
      // Column → value, filtered by what the schema actually has (minimal test schemas drop what
      // they lack instead of throwing). Everything below the divider is a column a reservation row
      // has always written and a devis row never did — specs/devis/devis-extras-parity-and-price-lock.md
      // §3 rules 8-11.
      const columns = {
        kind: 'devis',
        devisNumber,
        devisStatus: 'draft',
        propertyId: Number(payloadWithDefaults.propertyId),
        clientId: Number(payloadWithDefaults.clientId),
        startDate: payloadWithDefaults.startDate,
        endDate: payloadWithDefaults.endDate,
        adults: Number(payloadWithDefaults.adults || 1),
        children: Number(payloadWithDefaults.children || 0),
        teens: Number(payloadWithDefaults.teens || 0),
        babies: Number(payloadWithDefaults.babies || 0),
        singleBeds: payloadWithDefaults.singleBeds != null && payloadWithDefaults.singleBeds !== '' ? Number(payloadWithDefaults.singleBeds) : null,
        doubleBeds: payloadWithDefaults.doubleBeds != null && payloadWithDefaults.doubleBeds !== '' ? Number(payloadWithDefaults.doubleBeds) : null,
        babyBeds: payloadWithDefaults.babyBeds != null && payloadWithDefaults.babyBeds !== '' ? Number(payloadWithDefaults.babyBeds) : null,
        checkInTime: payloadWithDefaults.checkInTime || property.defaultCheckIn || '15:00',
        checkOutTime: payloadWithDefaults.checkOutTime || property.defaultCheckOut || '10:00',
        platform: payloadWithDefaults.platform || 'direct',
        totalPrice: roundMoney(quote.totalPrice),
        touristTaxRate: roundMoney(quote.touristTaxRate || 0),
        touristTaxTotal: roundMoney(quote.touristTaxTotal || 0),
        discountPercent: Number(payloadWithDefaults.discountPercent || 0),
        ...stayDiscountFields(payloadWithDefaults),
        ...stayDiscountColumnsOf(quote),
        customPrice: payloadWithDefaults.customPrice !== undefined && payloadWithDefaults.customPrice !== null && payloadWithDefaults.customPrice !== '' ? Number(payloadWithDefaults.customPrice) : null,
        finalPrice: roundMoney(quote.finalPrice),
        depositAmount: roundMoney(quote.depositAmount),
        depositDueDate: quote.depositDueDate || null,
        balanceAmount: roundMoney(quote.balanceAmount),
        balanceDueDate: quote.balanceDueDate || null,
        cautionAmount: roundMoney(payloadWithDefaults.cautionAmount != null ? payloadWithDefaults.cautionAmount : (property.defaultCautionAmount || 0)),
        notes: String(payloadWithDefaults.notes || ''),
        validUntil,
        createdAt,
        pdfLanguage: insertedPdfLanguage,
        // ── parity with a reservation row ──
        breakfastTime: payloadWithDefaults.breakfastTime || null,
        extraGuestSurchargeOffered: payloadWithDefaults.extraGuestSurchargeOffered ? 1 : 0,
        touristTaxInComplement: payloadWithDefaults.touristTaxInComplement ? 1 : 0,
        // The tariff this devis is quoted under — replayed for as long as it stays valid (rule 13).
        tariffSnapshot: quote.tariffSnapshot ? JSON.stringify(quote.tariffSnapshot) : null,
        // specs/sas/force-item-to-complement.md rule 19 — the arrival complement the engine priced, carried
        // to the reservation at conversion.
        complementAmount: roundMoney(quote.complementAmount || 0),
        // pricing-components rules 31, 61, 63, 91 (owner 2026-11-15) — a devis quoted from now on is served by the sale-line readers.
        readsSaleLines: 1,
      };
      const names = Object.keys(columns).filter(hasReservationColumn);
      const info = database
        .prepare(`INSERT INTO reservations (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
        .run(...names.map((name) => columns[name]));
      const devisId = info.lastInsertRowid;
      persistLines(devisId, quote);
      staySeams.persist(devisId, payload, quote, database);
      const afterSnapshot = snapshotFromDb(devisId);
      addHistoryEntry(devisId, 'create', computeAuditChanges({}, afterSnapshot));
      return devisId;
    });
    const devisId = tx();
    return { ok: true, status: 201, data: findById(devisId) };
  }

  // `source` is 'operator' for the back-office save, 'public' for a website request updated in place
  // (`updateFromPublicRequest`): the history then says so, and the « modifiée après envoi » flag is set
  // by the guest and cleared by the operator's next save (specs/site/public-request-abuse-and-grouping.md
  // rules 13-14).
  // specs/devis/devis-accept-to-reservation.md rule 11 — a devis holds no slot and never carries a placed
  // session: sessions need a reservation, so the hours of a devis are sold hours only.
  const NO_SESSIONS_ON_DEVIS = { error: 'Les séances de bain se placent sur une réservation, pas sur un devis.', status: 409, code: 'DEVIS_NO_SESSIONS' };
  function placedSessionsRefusal(selectedResources) {
    const placed = (Array.isArray(selectedResources) ? selectedResources : [])
      .some((line) => line && Array.isArray(line.sessions) && line.sessions.length > 0);
    return placed ? NO_SESSIONS_ON_DEVIS : null;
  }
  function hasPlacedSessions(reservationId) {
    try {
      return database.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').all(Number(reservationId))
        .some((row) => parseJsonArray(row.sessions).length > 0);
    } catch { return false; }
  }

  function update(id, rawPayload, { source = 'operator', flagAfterSend = false } = {}) {
    const numId = Number(id);
    const existing = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const judged = staySeams.judge(rawPayload, existing);
    if (judged.refusal) return judged.refusal;
    const payload = judged.body;
    const channelRefusal = devisChannelRefusal(payload);
    if (channelRefusal) return channelRefusal;
    // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — a converted quote is a reservation now: saving
    // it would re-date it and, once expired, re-price it at today's tariffs. Its reservation is edited
    // instead.
    if (existing.devisStatus === 'converted') {
      return { error: 'Devis converti en réservation : la réservation se modifie à sa place.', status: 409, code: 'DEVIS_CONVERTED' };
    }
    // specs/tech/reservations-backend-mvc.md rule 15 — what the devis already stores is not re-judged.
    const inputRefusal = lineInputRefusal(payload, bookingLines.getStoredTypedCounts(numId), existing);
    if (inputRefusal) return { ...inputRefusal, status: 400 };
    const property = database.prepare('SELECT * FROM properties WHERE id = ?').get(Number(payload.propertyId || existing.propertyId));
    if (!property) return { error: 'Logement introuvable', status: 404 };
    // specs/payments/payment-link-lifecycle.md rule 46 — only a move (dates or logement) onto held nights is refused: a devis
    // already there keeps its other edits.
    const next = {
      propertyId: Number(payload.propertyId || existing.propertyId),
      startDate: payload.startDate || existing.startDate,
      endDate: payload.endDate || existing.endDate,
    };
    // specs/tech/reservations-backend-mvc.md rule 13 — only an edited date is held to the horizon.
    const datesRefusal = stayDatesRefusal(next.startDate, next.endDate, { stored: existing });
    if (datesRefusal) return datesRefusal;
    const itemsRefusal = stayItemDatesRefusal({
      options: payload.selectedOptions, resources: payload.selectedResources, startDate: next.startDate, endDate: next.endDate,
      stored: bookingLines.getStoredItemDates(numId),
    });
    if (itemsRefusal) return itemsRefusal;
    const noSessions = placedSessionsRefusal(payload.selectedResources);
    if (noSessions) return noSessions;
    const validityRefusal = validUntilRefusal(payload.validUntil, existing.validUntil);
    if (validityRefusal) return validityRefusal;
    const moved = next.propertyId !== Number(existing.propertyId) || next.startDate !== existing.startDate || next.endDate !== existing.endDate;
    // Rule 55 (R10-1) — a move onto closed nights, whatever the source; rule 46 — onto held nights, by the operator. A composed devis: on every property of its composition,
    // and a property ADDED to it without a move is judged too (the ones it already stood on keep their other edits).
    const stayIds = propertyIdsOfStay(payload, existing, next);
    const storedIds = moved ? [] : (staySeams.propertyIdsOf({}, existing) || [Number(existing.propertyId)]);
    const judgedIds = moved ? stayIds : stayIds.filter((propertyId) => !storedIds.includes(propertyId));
    if (judgedIds.length) {
      const refused = everyProperty(judgedIds, closedDatesRefusal, next)
        || (source === 'operator' ? everyProperty(judgedIds, heldDatesRefusal, next, { excludeIds: [numId] }) : null);
      if (refused) return refused;
    }

    // specs/tourist-tax/tourist-tax-included-services-deduction.md rules 4-5 — a service included in the rate
    // cannot be dropped from a devis any more than from a reservation: the fiche locks its Switch ON
    // and the model makes it a guarantee, so the quoted tourist tax never depends on a keystroke.
    // Bounded by what the devis ALREADY carries — nothing is ever added to an existing devis.
    const restoredIncludedOptionIds = payload.stayComposition || composes(database, numId) ? [] : carriedOfferedDefaultsToRestore({
      propertyId: Number(payload.propertyId || existing.propertyId),
      carriedOptionIds: database
        .prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?')
        .all(numId)
        .map((r) => Number(r.optionId)),
      submittedOptionIds: (payload.selectedOptions || []).map((o) => Number(o.optionId)),
      defaultsModel: propertyOptionDefaultsModel.buildModel(database),
    });
    // Multi-property-stays rules 17, 28 — on a composed devis the guard is per property: each line's own property decides what it includes.
    const restoredIncludedLines = payload.stayComposition && ['multi', 'privatization'].includes(payload.stayCompositionMode)
      ? carriedIncludedServicesToRestore({
        leadPropertyId: Number(payload.propertyId || existing.propertyId),
        carriedLines: database.prepare('SELECT optionId, propertyId, COALESCE(stayWide, 0) AS stayWide FROM reservation_options WHERE reservationId = ?').all(numId),
        submittedLines: payload.selectedOptions || [],
        includedPropertyIds: (payload.stayComposition.properties || []).filter((row) => row.occupied).map((row) => Number(row.propertyId)),
        defaultsModel: propertyOptionDefaultsModel.buildModel(database),
      })
      : [];
    const payloadWithIncluded = restoredIncludedOptionIds.length + restoredIncludedLines.length === 0 ? payload : {
      ...payload,
      selectedOptions: [
        ...(payload.selectedOptions || []),
        ...restoredIncludedOptionIds.map((optionId) => ({ optionId, quantity: 1 })),
        ...restoredIncludedLines.map((line) => ({ ...line, quantity: 1, offered: !line.stayWide })),
      ],
      offeredOptionIds: Array.from(new Set([
        ...((payload.offeredOptionIds || []).map((optId) => Number(optId))),
        ...restoredIncludedOptionIds,
      ])),
    };

    // §3.2 rule 7 — backfill `validUntil` when the existing row has an empty value and the payload
    // doesn't override. This silently rescues legacy devis (NULL validUntil) on the first edit
    // without needing a data migration. specs/devis/devis-extras-parity-and-price-lock.md §3 rule 14: a
    // devis that had EXPIRED is re-priced by `computeQuote`, so saving it re-issues a validity
    // window from today — the quote the operator just refreshed is a quote they can send again.
    // §3.2 rule 7 reading R32-RES-M1 — the one resolver, shared with the fiche's live quote.
    const resolvedValidUntil = payload.validUntil !== undefined && payload.validUntil !== null
      ? payload.validUntil
      : validUntilOf(existing, { startDate: payload.startDate, reissueExpired: true });
    // specs/payments/deposit-blocks-the-dates.md rule 17 — the quote's due dates hang off the validity
    // date the save is about to write, never the expired one it replaces: a re-issued devis owes its
    // single payment on its new validity date, on the fiche and on the PDF alike.
    const quote = computeQuote({ ...payloadWithIncluded, validUntil: resolvedValidUntil }, existing, property);
    const updateDiscountRefusal = stayDiscountRefusal(quote);
    if (updateDiscountRefusal) return updateDiscountRefusal;
    const updateAlert = staleTypedCounts(payloadWithIncluded, quote, existing);
    if (updateAlert) return updateAlert;
    if (quote.code === insuranceOffer.NOT_OFFERED.code || quote.code === resourceOffer.NOT_OFFERED.code) return { error: quote.error, status: quote.status, code: quote.code };
    // Capture the audit baseline BEFORE persisting (fixes the former always-empty update history).
    const beforeSnapshot = snapshotFromDb(numId);

    const tx = database.transaction(() => {
      // pdfLanguage (specs/devis/devis-english-language.md §3 rule 1): preserve existing when not in
      // payload; coerce a malformed value back to existing rather than 'fr' (no silent reset).
      const nextPdfLanguage = (() => {
        if (payload.pdfLanguage === undefined || payload.pdfLanguage === null) {
          return existing.pdfLanguage || 'fr';
        }
        const v = String(payload.pdfLanguage).toLowerCase();
        return ['fr', 'en'].includes(v) ? v : (existing.pdfLanguage || 'fr');
      })();
      // Column → value, same dynamic shape as `create` above: the schema decides which ones exist,
      // and the four parity columns (breakfastTime, extraGuestSurchargeOffered,
      // touristTaxInComplement, tariffSnapshot) are written like a reservation's
      // (specs/devis/devis-extras-parity-and-price-lock.md §3 rules 8-11).
      const columns = {
        propertyId: Number(payload.propertyId || existing.propertyId),
        clientId: Number(payload.clientId || existing.clientId),
        devisStatus: payload.status || existing.devisStatus,
        startDate: payload.startDate || existing.startDate,
        endDate: payload.endDate || existing.endDate,
        adults: Number(payload.adults ?? existing.adults),
        children: Number(payload.children ?? existing.children),
        teens: Number(payload.teens ?? existing.teens),
        babies: Number(payload.babies ?? existing.babies),
        singleBeds: payload.singleBeds != null && payload.singleBeds !== '' ? Number(payload.singleBeds) : null,
        doubleBeds: payload.doubleBeds != null && payload.doubleBeds !== '' ? Number(payload.doubleBeds) : null,
        babyBeds: payload.babyBeds != null && payload.babyBeds !== '' ? Number(payload.babyBeds) : null,
        checkInTime: payload.checkInTime || existing.checkInTime,
        checkOutTime: payload.checkOutTime || existing.checkOutTime,
        platform: payload.platform || existing.platform,
        totalPrice: roundMoney(quote.totalPrice),
        touristTaxRate: roundMoney(quote.touristTaxRate || 0),
        touristTaxTotal: roundMoney(quote.touristTaxTotal || 0),
        discountPercent: Number(payload.discountPercent ?? existing.discountPercent ?? 0),
        ...(hasStayDiscountFields(payload) ? stayDiscountFields(payload) : {}),
        ...stayDiscountColumnsOf(quote),
        customPrice: payload.customPrice !== undefined && payload.customPrice !== null && payload.customPrice !== ''
          ? Number(payload.customPrice)
          : (existing.customPrice == null ? null : Number(existing.customPrice)),
        finalPrice: roundMoney(quote.finalPrice),
        depositAmount: roundMoney(quote.depositAmount),
        depositDueDate: quote.depositDueDate || null,
        balanceAmount: roundMoney(quote.balanceAmount),
        balanceDueDate: quote.balanceDueDate || null,
        cautionAmount: roundMoney(payload.cautionAmount ?? existing.cautionAmount ?? 0),
        notes: String(payload.notes ?? existing.notes ?? ''),
        validUntil: resolvedValidUntil,
        pdfLanguage: nextPdfLanguage,
        // ── parity with a reservation row ──
        breakfastTime: payload.breakfastTime !== undefined ? (payload.breakfastTime || null) : (existing.breakfastTime || null),
        extraGuestSurchargeOffered: (payload.extraGuestSurchargeOffered !== undefined
          ? payload.extraGuestSurchargeOffered : existing.extraGuestSurchargeOffered) ? 1 : 0,
        touristTaxInComplement: (payload.touristTaxInComplement !== undefined
          ? payload.touristTaxInComplement : existing.touristTaxInComplement) ? 1 : 0,
        // Written once, at creation, and replayed by every later save — except when the quote had
        // expired and was just re-priced, where the fresh snapshot IS the new promise.
        tariffSnapshot: quote.tariffSnapshot ? JSON.stringify(quote.tariffSnapshot) : (existing.tariffSnapshot || null),
        complementAmount: roundMoney(quote.complementAmount || 0),
        publicUpdatedAfterSendAt: source === 'public'
          ? (flagAfterSend ? sqliteNow() : (existing.publicUpdatedAfterSendAt || null))
          : null,
      };
      const names = Object.keys(columns).filter(hasReservationColumn);
      database
        .prepare(`UPDATE reservations SET ${names.map((n) => `${n} = ?`).join(', ')}, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'`)
        .run(...names.map((name) => columns[name]), numId);
      persistLines(numId, quote);
      staySeams.persist(numId, payload, quote, database);
      const afterSnapshot = snapshotFromDb(numId);
      const changes = computeAuditChanges(beforeSnapshot, afterSnapshot);
      if (source === 'public') addHistoryEntry(numId, 'public_update', changes);
      else if (changes.length > 0) addHistoryEntry(numId, 'update', changes);
    });
    tx();
    const retiredLinks = retireStaleLinks(numId);
    return { ok: true, data: { ...findById(numId), ...(retiredLinks.length ? { retiredPaymentLinks: retiredLinks.length } : {}) } };
  }

  /**
   * Whatever path re-priced the devis (the operator's save, a guest's request sent again), an open payment
   * link that bills another amount than the quote now asks is abandoned at once and deactivated at its
   * provider after the commit; the poll retries a refusal and books the link at its own amount if the guest
   * paid it anyway (specs/site/public-online-payment.md rule 14, specs/payments/reservation-payment-ledger.md rules 29-31).
   */
  function retireStaleLinks(devisId) {
    const exists = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get();
    if (!exists) return [];
    const { staleLinks } = require('../../finance/utils/ledgerLinks');
    const row = database.prepare("SELECT depositAmount, balanceAmount FROM reservations WHERE id = ? AND kind = 'devis'").get(devisId);
    const open = database.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' ORDER BY id").all(devisId);
    const hasSplit = row && row.depositAmount != null && row.balanceAmount != null;
    let stale = hasSplit ? staleLinks(open, row) : [];
    // « Payer l'acompte » charges installment 1 of the offer as it stands: a devis re-priced (or no longer offering installments) retires it
    // (specs/payments/quote-full-or-installments.md rule 17).
    const depositLinks = open.filter((l) => l.type === 'installment-deposit');
    if (depositLinks.length > 0) {
      const current = require('../../pricing/utils/quoteInstallmentDeposit').installmentDepositOf(database, devisId);
      stale = stale.concat(depositLinks.filter((l) => !current || Number(l.amountCents) !== current.amountCents));
    }
    // Prepaid money held (a gift voucher) lowers what the site's « Payer » charges below the devis's own acompte: the public
    // links are then judged by that amount, so a link already reduced is kept (site-quote-email rule 14d).
    const pay = require('../../payments/utils/publicDevisPaymentLink');
    if (open.some(pay.isPublicLink) && require('../../finance/utils/prepaidSources').heldCentsFor(devisId) > 0) {
      const full = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(devisId);
      stale = stale.filter((l) => !pay.isPublicLink(l)).concat(pay.mismatchedPublicLinks(full, open));
    }
    return retireLinks(devisId, stale);
  }

  /**
   * Retires the given open links the way a re-pricing does: cancelled locally at once (reason `amount-changed`,
   * remote-deactivation marker), a history entry, then settled after the commit — a link the guest paid meanwhile is booked by
   * the poll, one the provider cannot answer for is retried by it.
   */
  function retireLinks(devisId, stale) {
    if (!stale || stale.length === 0) return [];
    const at = new Date().toISOString();
    const retire = database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'amount-changed' WHERE id = ? AND status = 'open'");
    const fmt = (cents) => require('../../reservations/utils/reservationLedger').formatEuros(Number(cents || 0) / 100);
    const retired = database.transaction(() => stale
      .filter((link) => retire.run(link.providerLinkId ? at : null, link.id).changes > 0)
      .map((link) => {
        addHistoryEntry(devisId, 'update', [{ field: 'paymentLinkRetired', label: 'Lien de paiement', from: fmt(link.amountCents), to: 'retiré : montant du devis modifié' }]);
        return { ...link, status: 'cancelled', remoteCancelPendingAt: link.providerLinkId ? at : null, cancelReason: 'amount-changed' };
      }))();
    if (retired.length === 0) return [];
    setImmediate(() => {
      const paymentLinksModel = require('../../payments/models/paymentLinksModel').buildModel(database);
      const paymentProviders = require('../../payments/utils/paymentProviders');
      const notificationService = require('../../emails/utils/notificationService');
      const { checkConflict } = require('../../payments/utils/paymentEffectDeps');
      require('../../payments/utils/retiredDevisLinks').settleRetiredDevisLinks(retired, {
        database, paymentLinksModel, devisModel: createModel(database), provider: paymentProviders.active(),
        notifyPaidAfterCancel: (link, options) => notificationService.notifyPaidAfterCancel(link, options),
        notifyConflict: (id) => notificationService.notifyBookingConflict(id),
        checkConflict,
      }).catch((err) => console.error('[devis] link deactivation:', err && err.message ? err.message : err));
    });
    return retired;
  }

  /**
   * A website request sent again for the same stay (specs/site/public-request-abuse-and-grouping.md rules
   * 12-14): the open devis takes the new party, times, options and resources, priced by the engine as
   * a creation would be (today's tariffs, the property's defaults), keeps its number, its token and
   * its acceptances, and appends `note` to its notes. A devis the operator already sent — status
   * `sent`/`accepted`, or a guest e-mail logged against it — is flagged « modifiée après envoi ».
   *
   * `payload` carries what `create` takes from a request (party, times, options, resources,
   * planningCardAsQuantity). The beds the operator arranged, the discount and a custom price stay.
   */
  function updateFromPublicRequest(id, payload, { note = '' } = {}) {
    const numId = Number(id);
    const existing = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const status = existing.devisStatus || 'draft';
    const emailed = (() => {
      try {
        return Boolean(database.prepare(`SELECT 1 FROM email_log l WHERE l.reservationId = ? AND l.status = 'sent' ${SITE_QUOTE_EXCLUDED} LIMIT 1`).get(numId));
      } catch { return false; }
    })();
    const wasSent = status === 'sent' || status === 'accepted' || emailed;
    const notes = [String(existing.notes || '').trim(), String(note || '').trim()].filter(Boolean).join('\n\n');
    const prepared = withCreationDefaults({
      ...payload,
      propertyId: Number(existing.propertyId),
      startDate: existing.startDate,
      endDate: existing.endDate,
      clientId: Number(existing.clientId),
    });
    return update(numId, {
      ...prepared,
      refreshPricingToCurrent: true,
      status,
      platform: devisChannelOf(existing.platform),
      singleBeds: existing.singleBeds,
      doubleBeds: existing.doubleBeds,
      notes,
    }, { source: 'public', flagAfterSend: wasSent });
  }

  /**
   * The guest wrote again about a quote the operator already handled
   * (specs/site/public-request-abuse-and-grouping.md rule 21): nothing of the quote changes but its notes,
   * which gain `note` (nothing when empty); a quote already sent is flagged so the operator reads it.
   */
  function appendPublicMessage(id, note) {
    const numId = Number(id);
    const existing = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const status = existing.devisStatus || 'draft';
    const emailed = (() => {
      try {
        return Boolean(database.prepare(`SELECT 1 FROM email_log l WHERE l.reservationId = ? AND l.status = 'sent' ${SITE_QUOTE_EXCLUDED} LIMIT 1`).get(numId));
      } catch { return false; }
    })();
    const wasSent = status === 'sent' || status === 'accepted' || emailed;
    const text = String(note || '').trim();
    database.transaction(() => {
      const before = snapshotFromDb(numId);
      if (text) {
        const notes = [String(existing.notes || '').trim(), text].filter(Boolean).join('\n\n');
        database.prepare("UPDATE reservations SET notes = ?, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(notes, numId);
      }
      if (wasSent && hasReservationColumn('publicUpdatedAfterSendAt')) {
        database.prepare("UPDATE reservations SET publicUpdatedAfterSendAt = ? WHERE id = ? AND kind = 'devis'").run(sqliteNow(), numId);
      }
      addHistoryEntry(numId, 'public_message', computeAuditChanges(before, snapshotFromDb(numId)));
    })();
    return { ok: true, data: findById(numId) };
  }

  // The operator opened the devis (GET /api/devis/:id): the first time is stamped, so the purge of
  // untouched website requests never deletes one somebody read (rule 10).
  function markOperatorSeen(id) {
    if (!hasReservationColumn('operatorSeenAt')) return;
    database.prepare("UPDATE reservations SET operatorSeenAt = ? WHERE id = ? AND kind = 'devis' AND operatorSeenAt IS NULL")
      .run(sqliteNow(), Number(id));
  }

  /**
   * Delete a website request nobody acted on (specs/site/public-request-abuse-and-grouping.md rule 10),
   * with every row that names it (its lines, history, CGV acceptance) and its number retired. Refuses —
   * `{ deleted: false }` — the moment anything says the operator handled it: a status other than
   * draft, a conversion, an opening, an edit, a guest e-mail or a payment link. The caller chooses
   * which rows are old enough; this re-checks that they are untouched, in the same transaction.
   */
  function purgePublicRequest(id) {
    const numId = Number(id);
    const tx = database.transaction(() => {
      const row = database.prepare(`
        SELECT r.id, r.devisNumber, r.clientId FROM reservations r
         WHERE r.id = ? AND r.kind = 'devis' AND r.requestOrigin = 'public'
           AND COALESCE(r.devisStatus, 'draft') = 'draft'
           AND r.convertedReservationId IS NULL
           AND r.operatorSeenAt IS NULL
           AND NOT EXISTS (SELECT 1 FROM reservation_history h WHERE h.reservationId = r.id
                            AND h.eventType NOT IN ('create', 'public_update', 'public_message', 'terms_accepted'))
           AND NOT EXISTS (SELECT 1 FROM email_log l WHERE l.reservationId = r.id AND l.templateId NOT IN (SELECT id FROM email_templates WHERE stableKey = 'site_quote'))
           AND NOT EXISTS (SELECT 1 FROM payment_links p WHERE p.reservationId = r.id
                            AND NOT (COALESCE(p.origin, '') = 'site-quote-mail' AND p.status IN ('expired', 'cancelled')
                                     AND p.remoteCancelPendingAt IS NULL AND p.lastLookAt IS NULL))
      `).get(numId);
      if (!row) return { deleted: false };
      const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('reservations') AND name NOT LIKE 'sqlite_%'").all()
        .map((t) => t.name)
        .filter((name) => database.prepare(`PRAGMA table_info("${name}")`).all().some((c) => c.name === 'reservationId'));
      tables.forEach((name) => database.prepare(`DELETE FROM "${name}" WHERE reservationId = ?`).run(numId));
      database.prepare("DELETE FROM reservations WHERE id = ? AND kind = 'devis'").run(numId);
      require('../../finance/utils/prepaidSources').releaseFor(numId, 'deleted');
      // specs/site/promo-codes.md rule 9 — a promo code's held use goes back with the request nobody acted on.
      require('../../pricing/utils/promoCodes').release(`lodging:${numId}`, 'deleted');
      return { deleted: true, clientId: row.clientId, devisNumber: row.devisNumber };
    });
    return tx();
  }

  // The engine's own condition (rule 26 reading R36b L1): the delay of the logement the converted stay is on now.
  // Rule 34 of domain-privatization — a composed stay's delay is its plugin's, as everywhere the schedule is read.
  function holdsPromise(devisRow, stay) {
    const lead = database.prepare('SELECT balanceDaysBefore FROM properties WHERE id = ?').get(stay.propertyId) || {};
    const property = stayScheduleSettings(database, { id: devisRow.convertedReservationId }, lead);
    return devisPromiseHeld({ devisPromise: devisRow, balanceDaysBefore: property.balanceDaysBefore });
  }

  function removeRefusal(id) {
    const existing = database.prepare(`SELECT id, convertedReservationId, platform, startDate, validUntil, depositAmount
      FROM reservations WHERE id = ? AND kind = 'devis'`).get(Number(id));
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    // The CGV acceptance of a converted request lives on this row and is the stay's proof
    // (specs/reservations/terms-acceptance-record.md rule 29): deleting the devis would cascade it away.
    if (existing.convertedReservationId && database.prepare('SELECT 1 FROM terms_acceptances WHERE reservationId = ?').get(existing.id)) {
      return { error: "Ce devis porte l'acceptation des CGV de la réservation qui en est issue : il ne peut pas être supprimé.", status: 409 };
    }
    if (carriesMoney(database, [existing.id])) {
      return { error: 'Un paiement est enregistré sur ce devis : le conserver plutôt que le supprimer.', status: 409, code: 'DEVIS_CARRIES_MONEY' };
    }
    // specs/payments/deposit-blocks-the-dates.md rule 21 (R34-RES-L1) — the stay reads the devis's promise on this row
    // (its single payment and deadline): deleting it would silently re-price the stay's schedule. A cancelled stay
    // is never re-priced nor brought back, so it holds no deadline any more (rule 23). Only a devis that made the promise
    // holds one (rule 26, R36-RES-L2): a direct devis owing one payment (rules 22, 24), the same condition as the engine.
    const stay = existing.convertedReservationId
      ? database.prepare("SELECT propertyId FROM reservations WHERE id = ? AND kind NOT IN ('devis', 'cancelled')").get(existing.convertedReservationId)
      : null;
    if (stay && holdsPromise(existing, stay)) {
      return { error: "Ce devis porte l'échéance de la réservation qui en est issue : il ne peut pas être supprimé.", status: 409, code: 'DEVIS_HOLDS_PROMISE' };
    }
    // Rule 27 (R37-RES-L2) — a link minted on the devis keeps its id and the stay reads it as its own: deleting the
    // devis would withdraw the link the guest is about to pay, unseen. Refused while it is open or still owes the
    // provider a deactivation or a last read.
    if (stay && stayLinkOnDevis(existing.id)) {
      return { error: 'Ce devis porte le lien de paiement de la réservation qui en est issue : il ne peut pas être supprimé.', status: 409, code: 'DEVIS_HOLDS_LINK' };
    }
    return null;
  }

  function stayLinkOnDevis(devisId) {
    if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get()) return false;
    const links = require('../../payments/models/paymentLinksModel').buildModel(database);
    return Boolean(links.liveLinkReasonForStay(devisId, [...PRE_ARRIVAL_TYPES, 'complement'], { openToo: true }));
  }

  function remove(id) {
    const refusal = removeRefusal(id);
    if (refusal) return refusal;
    database.prepare("DELETE FROM reservations WHERE id = ? AND kind = 'devis'").run(Number(id));
    // SDK 2.33.0 — what a plugin's prepaid instrument held for this quote goes back to it.
    require('../../finance/utils/prepaidSources').releaseFor(Number(id), 'deleted');
    // specs/site/promo-codes.md rule 9 — deleted or refused: the promo code's held use is given back.
    require('../../pricing/utils/promoCodes').release(`lodging:${Number(id)}`, 'deleted');
    return { ok: true, data: { success: true } };
  }

  // The links a devis may have issued must not stay payable once the row is gone.
  async function deactivateLinksBeforeRemove(id) {
    const paymentLinksModel = require('../../payments/models/paymentLinksModel').buildModel(database);
    return require('../../payments/utils/paymentLinkDeactivation').deactivateOpenLinksBeforeDelete(Number(id), { paymentLinksModel });
  }

  // Copy a booking's line graph from one reservations row to another (used by both convert flows).
  // Delegated to the shared store so what was quoted is what gets booked, column for column:
  // scheduled occurrences, hourly sessions and Complément routing included
  // (specs/devis/devis-extras-parity-and-price-lock.md §3 rules 19-20).
  function copyLineGraph(fromId, toId) {
    bookingLines.copyLineGraph(fromId, toId);
  }

  // The row-level fields a conversion must carry across, when the target schema has them. They are
  // NOT part of the historic INSERT lists: a converted devis used to arrive with no breakfast time,
  // no offered extra-guest surcharge and no tariff snapshot (§3 rule 19).
  function carryOverColumns(sourceRow, targetId, extra = {}) {
    const values = {
      breakfastTime: sourceRow.breakfastTime || null,
      extraGuestSurchargeOffered: sourceRow.extraGuestSurchargeOffered ? 1 : 0,
      touristTaxInComplement: sourceRow.touristTaxInComplement ? 1 : 0,
      tariffSnapshot: sourceRow.tariffSnapshot || null,
      readsSaleLines: Number(sourceRow.readsSaleLines || 0) === 1 ? 1 : 0,
      // Devis-discount-line rule 12 — the stay discount survives acceptance (and the copy back to a devis).
      stayDiscountMode: sourceRow.stayDiscountMode || null,
      stayDiscountValue: sourceRow.stayDiscountValue == null ? null : sourceRow.stayDiscountValue,
      stayDiscountLabel: sourceRow.stayDiscountLabel || null,
      stayDiscountAmount: sourceRow.stayDiscountAmount == null ? null : sourceRow.stayDiscountAmount,
      stayDiscountShares: sourceRow.stayDiscountShares || null,
      ...extra,
    };
    const names = Object.keys(values).filter(hasReservationColumn);
    if (names.length === 0) return;
    database
      .prepare(`UPDATE reservations SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`)
      .run(...names.map((name) => values[name]), targetId);
  }

  function provenComplementOf(reservationId) {
    const sum = (table, amount) => {
      try {
        return Number(database.prepare(`SELECT COALESCE(SUM(${amount}), 0) AS t FROM ${table}
          WHERE reservationId = ? AND COALESCE(offered, 0) = 0 AND COALESCE(inComplement, 0) = 1`).get(reservationId).t || 0);
      } catch { return 0; }
    };
    const row = database.prepare('SELECT finalPrice, touristTaxTotal, touristTaxInComplement, depositAmount, balanceAmount FROM reservations WHERE id = ?').get(reservationId);
    return provenComplementAmount({
      ...row,
      optionsTotal: sum('reservation_options', 'totalPrice'),
      customTotal: sum('reservation_custom_options', 'amount'),
      resourcesTotal: sum('reservation_resources', 'totalPrice'),
    }) || 0;
  }

  // The schedule a converted stay starts with. A devis owing one payment (D23, or stored with no acompte: rule 22)
  // gives it due on its validity date, never before today. A devis stored with an acompte outside D23 keeps its stored
  // columns as they were (rule 5 reading R33: the conversion keeps the devis's promise). An acompte link paid on
  // columns that still hold that acompte (not re-stored yet, specs/payments/deposit-blocks-the-dates.md rule 20) is the money
  // those columns asked for: the stay keeps them, never a 0 € acompte under a paid link.
  function convertedSchedule(devisRow, leadProperty, { paidLinkType = null } = {}) {
    const property = stayScheduleSettings(database, devisRow, leadProperty);
    const stored = {
      depositAmount: devisRow.depositAmount, depositDueDate: devisRow.depositDueDate,
      balanceAmount: devisRow.balanceAmount, balanceDueDate: devisRow.balanceDueDate,
    };
    if (paidLinkType === 'deposit' && Number(devisRow.depositAmount) > 0) return stored;
    const single = isDirectChannel(devisChannelOf(devisRow.platform)) && (isGeneralDepositOff(database) || devisPromisesOnePayment({
      startDate: devisRow.startDate, validUntil: devisRow.validUntil, balanceDaysBefore: property.balanceDaysBefore,
      depositAmount: devisRow.balanceAmount == null ? null : devisRow.depositAmount,
    }));
    if (!single) return stored;
    const read = resolvePaymentSchedule(devisRow, property);
    return {
      depositAmount: 0,
      depositDueDate: null,
      balanceAmount: read.balanceAmount,
      balanceDueDate: read.balanceAmount > 0 ? devisPromiseDueDate({ validUntil: devisRow.validUntil, bookingDate: todayIso() }) : null,
    };
  }

  // `options.allowConflict` is for the paid-link path only: the money is already in, so the stay is
  // created anyway and the caller flags the clash (specs/devis/devis-accept-to-reservation.md rules 9 and 10).
  // `options.paidLinkType` names the link whose payment converts (convertedSchedule).
  function convertToReservation(id, options = {}) {
    const numId = Number(id);
    let devisRow = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!devisRow) return { error: 'Devis non trouvé', status: 404 };
    if (devisRow.convertedReservationId) return { error: 'Ce devis a déjà été converti en réservation', status: 400 };
    // specs/tech/reservations-backend-mvc.md rule 13 — the stay takes the devis's dates as stored, past the horizon or not.
    const datesRefusal = stayDatesRefusal(devisRow.startDate, devisRow.endDate, { stored: devisRow });
    if (datesRefusal) return datesRefusal;
    // Multi-property-stays rule 4 — a composed devis stored on a named channel is refused on a manual conversion; the payment-link readers never see it,
    // and the paid-link path (`allowConflict`) converts it: the money is in.
    const channelRefusal = options.allowConflict ? null : staySeams.conversionChannelRefusal(devisRow);
    if (channelRefusal) return channelRefusal;
    // Rule 23 — a devis stored before the rule on another channel converts as the direct sale its link charged (migration at boot; here for a row stored since).
    if (normalizeChannelOf(numId)) devisRow = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis'").get(numId);
    const property = database.prepare('SELECT * FROM properties WHERE id = ?').get(devisRow.propertyId);
    if (!property) return { error: 'Logement introuvable', status: 404 };

    if (!options.allowConflict) {
      // Rule 10 — a plugin that composes the stay may refuse its conversion (taken properties, outside bookings) before the lead property is judged.
      const pluginRefusal = staySeams.conversionRefusal(devisRow);
      if (pluginRefusal) return pluginRefusal;
      const { getNightBlocksFromTimes } = require('../../reservations/utils/occupancy');
      const reservations = require('../../reservations/models/reservationsModel').create(database);
      const unavailable = reservations.validateAvailability(
        devisRow.propertyId, devisRow.startDate, devisRow.endDate, devisRow.checkInTime, devisRow.checkOutTime,
        null, getNightBlocksFromTimes(devisRow.checkInTime, devisRow.checkOutTime), { allowPastDates: true },
      );
      if (unavailable) return { error: unavailable.error, status: 409, code: 'DATES_UNAVAILABLE' };
      // Rule 2 of edit-reservation-blocked-by-overlap — the beds the property does not have are refused on a conversion as on a creation.
      // Composed-stay-solo-parity rules 6-7 — never against the lead property of a composed devis (its beds are judged property by property), and « Forcer l'enregistrement » lifts it.
      const bedsJudged = !options.forceCapacity && !composes(database, devisRow.id);
      for (const [column, label] of bedsJudged ? [['singleBeds', 'simples'], ['doubleBeds', 'doubles']] : []) {
        const wanted = devisRow[column];
        if (wanted != null && wanted !== '' && Number(wanted) > Number(property[column] || 0)) {
          return {
            error: `Le nombre de lits ${label} (${wanted}) dépasse la capacité du logement (${property[column] || 0}).`,
            status: 400, code: 'BEDS_OVER_CAPACITY',
          };
        }
      }
      // Rule 10 — a devis holds no stock: this is the only place left to judge it.
      const noStock = reservations.heldStockRefusal(devisRow);
      if (noStock) return { error: noStock, status: 409, code: 'STOCK_UNAVAILABLE' };
    }

    // D23 (specs/payments/deposit-blocks-the-dates.md rule 19) — the stay owes what the devis asked for: its schedule as the
    // devis reads it, the single payment of a devis whose solde fell on or before its validity date included,
    // due on that date (never before today: an expired quote converted late). The engine keeps it on the
    // reservation's later saves (scheduleQuoteInputs → devisPromise).
    const schedule = convertedSchedule(devisRow, property, { paidLinkType: options.paidLinkType || null });

    const tx = database.transaction(() => {
      const info = database.prepare(`
        INSERT INTO reservations (
          kind, propertyId, clientId, startDate, endDate, adults, children, teens, babies,
          singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform,
          totalPrice, touristTaxRate, touristTaxTotal, discountPercent, customPrice, finalPrice,
          depositAmount, depositDueDate, depositPaid, balanceAmount, balanceDueDate, balancePaid,
          cautionAmount, notes, sourceType
        ) VALUES ('reservation', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, 'manual')
      `).run(
        devisRow.propertyId, devisRow.clientId, devisRow.startDate, devisRow.endDate,
        devisRow.adults, devisRow.children, devisRow.teens, devisRow.babies,
        devisRow.singleBeds, devisRow.doubleBeds, devisRow.babyBeds, devisRow.checkInTime, devisRow.checkOutTime, devisRow.platform,
        devisRow.totalPrice, devisRow.touristTaxRate, devisRow.touristTaxTotal, devisRow.discountPercent, devisRow.customPrice, devisRow.finalPrice,
        schedule.depositAmount, schedule.depositDueDate, schedule.balanceAmount, schedule.balanceDueDate, devisRow.cautionAmount, devisRow.notes,
      );
      const reservationId = info.lastInsertRowid;
      copyLineGraph(numId, reservationId);
      staySeams.carryOnConversion(numId, reservationId);
      // The guest already told us how they read and when they want breakfast — the reservation must
      // not ask again (§3 rule 19). `pdfLanguage` becomes the reservation's `emailLanguage`: the
      // operator picked EN for the quote, the automatic emails follow.
      //
      // `requestOrigin` travels too (specs/site/site-english-version.md rule 13). Until it did, a
      // reservation born of a website request looked internal the moment it became real: the origin
      // badge lived only on the devis, so the site's share of the bookings disappeared exactly when
      // the booking stopped being hypothetical. `pdfLanguage` follows for the same reason — the
      // quote PDF and the emails read from two different columns.
      carryOverColumns(devisRow, reservationId, {
        emailLanguage: String(devisRow.pdfLanguage || 'fr').toLowerCase() === 'en' ? 'en' : 'fr',
        pdfLanguage: String(devisRow.pdfLanguage || 'fr').toLowerCase() === 'en' ? 'en' : 'fr',
        requestOrigin: devisRow.requestOrigin || null,
        // The source travels with the origin (specs/site/site-traffic-analytics.md rule 17), for the same
        // reason: dropped here, the site's share would vanish the moment a booking became real.
        attributionChannel: devisRow.attributionChannel || null,
        attributionLabel: devisRow.attributionLabel || null,
        attribution: devisRow.attribution || null,
        attributionAt: devisRow.attributionAt || null,
      });
      // specs/sas/force-item-to-complement.md rule 19 — the arrival complement travels with the lines it is
      // made of (written after the routing columns above). A devis stored before it kept that amount
      // is given the one its own totals prove.
      if (hasReservationColumn('complementAmount')) {
        const stored = roundMoney(devisRow.complementAmount || 0);
        const proven = stored > 0 ? stored : provenComplementOf(reservationId);
        if (proven > 0) database.prepare('UPDATE reservations SET complementAmount = ? WHERE id = ?').run(proven, reservationId);
      }
      // Newly-real reservation → give it a number (specs/reservations/reservation-number-and-search.md §3 rule 5).
      assignReservationNumberIfMissing(database, reservationId);

      database.prepare("UPDATE reservations SET devisStatus = 'converted', convertedReservationId = ?, updatedAt = datetime('now') WHERE id = ? AND kind = 'devis'").run(reservationId, numId);

      const insertHistory = database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields, createdAt) VALUES (?, ?, ?, ?)');
      for (const entry of database.prepare('SELECT id, eventType, changedFields, createdAt FROM reservation_history WHERE reservationId = ? ORDER BY createdAt ASC').all(numId)) {
        insertHistory.run(reservationId, entry.eventType, entry.changedFields, entry.createdAt);
      }
      require('../../reservations/utils/staleLinksOfStay').retireStaleLinksOfStay(database, reservationId);
      // specs/payments/payment-link-lifecycle.md rule 32 (Adrien's case b) — the first of two devis paid holds the nights
      // (its paid link is money, rule 37) and withdraws the other's link; a « Convertir » without money takes nothing.
      require('../../reservations/utils/datesTaken').withdrawForStay(database, reservationId);
      return reservationId;
    });
    const reservationId = tx();
    // specs/site/promo-codes.md rule 9 — the quote became a stay: the promo code's held use becomes a confirmed one, now naming the reservation.
    const stayNumber = hasReservationColumn('reservationNumber') ? (database.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(reservationId) || {}).reservationNumber : null;
    require('../../pricing/utils/promoCodes').confirm(`lodging:${numId}`, { label: `Réservation ${stayNumber || reservationId}`, path: `/reservations/${reservationId}` });
    return { ok: true, data: { success: true, reservationId } };
  }

  // specs/payments/payment-link-lifecycle.md rules 46 and 55, readings of 2026-11-01 (audit R11-2, review of #915) — the devis
  // copies the stay's nights, so it is judged like any devis creation. A source that holds them refuses its own copy
  // with its own reason and is never listed: the operator is on that fiche. `locksStay` marks the refusals the stay
  // itself causes (its nights closed, or held by itself), which the fiche shows before the action is tried.
  function convertRefusalOf(reservation) {
    const sessionsRefusal = () => ({ locksStay: true, refusal: { ...NO_SESSIONS_ON_DEVIS, error: 'Des séances de bain sont placées sur la fiche : retirez-les avant de la transformer en devis.' } });
    const range = { propertyId: reservation.propertyId, startDate: reservation.startDate, endDate: reservation.endDate };
    const stayIds = propertyIdsOfStay({}, reservation, range);
    const closed = everyProperty(stayIds, closedDatesRefusal, range);
    if (closed) return { locksStay: true, refusal: { ...closed, error: 'Logement fermé sur ces dates : devis non créé.' } };
    const { heldOverlaps, stayRefs } = require('../../reservations/utils/datesTaken');
    const holders = [...new Map(stayIds.flatMap((propertyId) => heldOverlaps(database, { ...range, propertyId })).map((row) => [Number(row.id), row])).values()]
      .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || a.id - b.id);
    const others = holders.filter((row) => Number(row.id) !== Number(reservation.id));
    const own = others.length < holders.length;
    // The stay's own lock (platform / already paid) is the reason that stays after the sessions are gone: it is named first (loop r3 prod-data-r3-4).
    if (!own && hasPlacedSessions(reservation.id)) return sessionsRefusal();
    if (holders.length === 0) return null;
    const ownReason = isDirectChannel(reservation.platform) ? 'Séjour déjà payé : devis non créé.' : 'Séjour de plateforme : devis non créé.';
    return {
      locksStay: own,
      refusal: {
        error: own ? ownReason : 'Dates déjà réservées : devis non créé.', status: 409, code: 'DATES_HELD',
        stays: stayRefs(database, others, String(range.startDate).slice(0, 4)),
      },
    };
  }

  function convertToDevisLockedReason(reservationId) {
    const reservation = database.prepare("SELECT id, propertyId, startDate, endDate, platform FROM reservations WHERE id = ? AND kind = 'reservation'").get(Number(reservationId));
    if (!reservation) return null;
    const refused = convertRefusalOf(reservation);
    return refused && refused.locksStay ? refused.refusal.error : null;
  }

  function convertFromReservation(reservationId) {
    const numId = Number(reservationId);
    const reservation = database.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'reservation'").get(numId);
    if (!reservation) return { error: 'Réservation introuvable', status: 404 };

    const refused = convertRefusalOf(reservation);
    if (refused) return refused.refusal;

    const devisNumber = database.generateDevisNumber();

    // §3.1 + §3.2 — populate createdAt + validUntil on the new devis row (rules 2 + 8).
    const createdAt = sqliteNow();
    const createdAtDate = todayIso();
    const quoteValidityDays = readQuoteValidityDays();
    const validUntil = computeValidUntil({ createdAtIsoDate: createdAtDate, startDateIso: reservation.startDate, quoteValidityDays }) || null;
    // The quote's own schedule, as findById will read it: its acompte due on its validity date, or no acompte
    // at all when its solde falls on or before that date (D23, specs/payments/deposit-blocks-the-dates.md rule 19).
    const property = database.prepare('SELECT id, depositPercent, balanceDaysBefore FROM properties WHERE id = ?').get(reservation.propertyId);
    const schedule = resolvePaymentSchedule(
      { ...reservation, validUntil, createdAt },
      { ...property, depositEnabled: readDepositEnabled(reservation.propertyId) },
    );

    const tx = database.transaction(() => {
      const info = database.prepare(`
        INSERT INTO reservations (
          kind, devisNumber, devisStatus, propertyId, clientId, startDate, endDate, adults, children, teens, babies,
          singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime, platform, totalPrice, touristTaxRate, touristTaxTotal,
          discountPercent, customPrice, finalPrice, depositAmount, depositDueDate, balanceAmount, balanceDueDate, cautionAmount, notes, validUntil, createdAt
        ) VALUES ('devis', ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        devisNumber, reservation.propertyId, reservation.clientId, reservation.startDate, reservation.endDate,
        reservation.adults, reservation.children, reservation.teens, reservation.babies,
        reservation.singleBeds, reservation.doubleBeds, reservation.babyBeds, reservation.checkInTime, reservation.checkOutTime, devisChannelOf(reservation.platform),
        reservation.totalPrice, reservation.touristTaxRate, reservation.touristTaxTotal, reservation.discountPercent, reservation.customPrice, reservation.finalPrice,
        schedule.depositAmount, schedule.depositDueDate, schedule.balanceAmount, schedule.balanceDueDate, reservation.cautionAmount || 0, reservation.notes,
        validUntil, createdAt,
      );
      const devisId = info.lastInsertRowid;
      copyLineGraph(numId, devisId);
      staySeams.carryOnConversion(numId, devisId);
      // Symmetric to the devis → réservation direction: the quote inherits what the fiche holds,
      // including the tariff the stay is priced under.
      carryOverColumns(reservation, devisId, {
        pdfLanguage: String(reservation.emailLanguage || 'fr').toLowerCase() === 'en' ? 'en' : 'fr',
      });
      return devisId;
    });
    const devisId = tx();
    return { ok: true, status: 201, data: findById(devisId) };
  }

  return {
    enrichDevis,
    resolvePaymentSchedule,
    restoreSinglePayments,
    normalizeChannelOf,
    normalizeLegacyChannels,
    list,
    updateFromPublicRequest,
    __retireStaleLinks: retireStaleLinks,
    retireLinks,
    appendPublicMessage,
    markOperatorSeen,
    purgePublicRequest,
    findById,
    recordOfferSnapshot,
    ensureOfferSnapshot,
    storedVersion,
    recomputeQuote,
    getHistory,
    updateStatus,
    create,
    update,
    previewExtension,
    extend,
    remove,
    removeRefusal,
    deactivateLinksBeforeRemove,
    convertToReservation,
    convertFromReservation,
    convertToDevisLockedReason,
  };
}

const defaultModel = createModel(db);
defaultModel.buildModel = createModel;
// Pure-function helpers exported for direct unit testing
// (specs/devis/devis-pdf-and-tourist-tax-fixes.md §7.1).
defaultModel.__test = { computeValidUntil, sqliteNow, mergePropertyDefaultsIntoPayload };

module.exports = defaultModel;
