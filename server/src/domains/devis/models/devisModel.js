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
const { withComposedPropertyLabel, composes } = require('../../catalogue/utils/stayComposers');
const vatRegimeModel = require('../../finance/models/vatRegimeModel');
const { stayDatesRefusal, entryDateMessage, stayItemDatesRefusal } = require('../../../shared/stayDates');
const { lineInputRefusal } = require('../../catalogue/utils/lineInputBounds');
const { partyOf, nightsOf, typedCountAlerts, typedCountsErrorPayload } = require('../../reservations/utils/typedCounts');
const { roundMoney } = require('../../pricing/utils/devisHelpers');
const { parisLocalIso } = require('../../../shared/parisDateTime');
const { devisPromiseHeld } = require('../../pricing/utils/paymentSchedule');
const { stayDiscountColumnsOf } = require('../../pricing/utils/stayDiscountStored');
const { stayDiscountFields, hasStayDiscountFields, stayDiscountRefusal } = require('../../pricing/utils/stayDiscountInput');
const propertyOptionDefaultsModel = require('../../catalogue/models/propertyOptionDefaultsModel');
const bookingLinesModel = require('../../reservations/models/bookingLinesModel');
const { computeValidUntil } = require('../../pricing/utils/devisValidity');
const { installmentsInputRefusal, storedSwitchOf, storedCountOf } = require('../../pricing/utils/quoteInstallmentOffer');
const { devisListRow } = require('../utils/devisListRow');
const { todayIso } = require('../../../shared/localDate');
const { carriesMoney } = require('../../clients/utils/deletionGuard');
const { PRE_ARRIVAL_TYPES } = require('../../../shared/paymentLinks');
const { mergePropertyDefaultsIntoPayload, carriedOfferedDefaultsToRestore } = require('../../catalogue/utils/propertyDefaultOptions');
const { carriedIncludedServicesToRestore } = require('../../reservations/utils/composedIncludedServices');
const { isPerPersonCardOption } = require('../../catalogue/utils/mealPortions');
const insuranceOffer = require('../../reservations/utils/insuranceOffer');
const resourceOffer = require('../../catalogue/utils/resourceOffer');
const staySeams = require('../../reservations/utils/staySeams');
const { stayScheduleSettings } = require('../../catalogue/utils/stayComposers');
const reservationWrites = require('../../reservations/models/devisWritesModel');
const { sqliteNow, parseJsonArray, devisChannelRefusal } = require('../utils/devisRowHelpers');
const { buildDevisHistory } = require('./devisHistoryModel');
const { buildDevisSchedule } = require('./devisScheduleModel');
const { buildDevisQuote } = require('./devisQuoteModel');
const { buildDevisPublicRequest } = require('./devisPublicRequestModel');
const { buildDevisConversion } = require('./devisConversionModel');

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
  const ctx = {
    database, HAS_PDF_LANGUAGE_COL, HAS_CUSTOM_IN_COMPLEMENT, HAS_OPTION_DISPLAY_TO_CLIENT, RESERVATION_COLUMNS, hasReservationColumn, bookingLines,
  };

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
    const closure = require('../ports/calendar').findCoveringClosureOn(database, propertyId, startDate, endDate);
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
      FROM read_reservations d
      LEFT JOIN read_clients c ON d.clientId = c.id
      LEFT JOIN read_properties p ON d.propertyId = p.id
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
    const row = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    return row ? withDatesTaken(enrichDevis(row)) : null;
  }

  function storedVersion(id) {
    const row = database.prepare("SELECT updatedAt FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    return row ? row.updatedAt : null;
  }

  function updateStatus(id, status) {
    const existing = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(Number(id));
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const allowed = new Set(['draft', 'sent', 'accepted']);
    const next = typeof status === 'string' ? status.trim() : '';
    if (!allowed.has(next)) return { error: 'Statut invalide', status: 400 };
    if (existing.devisStatus === 'converted') return { error: 'Un devis converti ne peut plus changer de statut', status: 400 };

    const before = snapshotFromDb(Number(id));
    before.status = existing.devisStatus;
    reservationWrites.updateReservationsDevisStatus(database, next, Number(id));
    // Re-sending is what the « modifiée après envoi » flag asks for (rule 14): a status set by the
    // operator closes it, like a save.
    if (hasReservationColumn('publicUpdatedAfterSendAt')) {
      reservationWrites.updateReservationsPublicUpdatedAfterSendAt(database, Number(id));
    }
    // The operator marking a devis « sent » is the sending the guest's offer is frozen at.
    if (next === 'sent' && hasReservationColumn('quoteOfferSnapshot')) recordOfferSnapshot(id);
    const after = snapshotFromDb(Number(id));
    const changes = computeAuditChanges(before, after);
    if (changes.length > 0) addHistoryEntry(Number(id), 'update', changes);
    return { ok: true, data: findById(id) };
  }

  function defaultPortionQuantity(database, payload, optionId) {
    const option = database.prepare('SELECT * FROM read_options WHERE id = ?').get(Number(optionId));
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
    const installmentsRefusal = installmentsInputRefusal(payload);
    if (installmentsRefusal) return { error: installmentsRefusal, status: 400, code: 'INVALID_QUOTE_INSTALLMENTS' };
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
    const property = database.prepare('SELECT * FROM read_properties WHERE id = ?').get(Number(payload.propertyId));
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
        quoteInstallmentsOffered: storedSwitchOf(payloadWithDefaults.quoteInstallmentsOffered),
        quoteInstallmentsCount: storedCountOf(payloadWithDefaults.quoteInstallmentsCount),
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
      const info = reservationWrites.insertReservations(database, names.join(', '), names.map(() => '?').join(', '), ...names.map((name) => columns[name]));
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
      return database.prepare('SELECT sessions FROM read_reservation_resources WHERE reservationId = ?').all(Number(reservationId))
        .some((row) => parseJsonArray(row.sessions).length > 0);
    } catch { return false; }
  }

  function update(id, rawPayload, { source = 'operator', flagAfterSend = false } = {}) {
    const numId = Number(id);
    const existing = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const judged = staySeams.judge(rawPayload, existing);
    if (judged.refusal) return judged.refusal;
    const payload = judged.body;
    const channelRefusal = devisChannelRefusal(payload);
    if (channelRefusal) return channelRefusal;
    const installmentsRefusal = installmentsInputRefusal(payload);
    if (installmentsRefusal) return { error: installmentsRefusal, status: 400, code: 'INVALID_QUOTE_INSTALLMENTS' };
    // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — a converted quote is a reservation now: saving
    // it would re-date it and, once expired, re-price it at today's tariffs. Its reservation is edited
    // instead.
    if (existing.devisStatus === 'converted') {
      return { error: 'Devis converti en réservation : la réservation se modifie à sa place.', status: 409, code: 'DEVIS_CONVERTED' };
    }
    // specs/tech/reservations-backend-mvc.md rule 15 — what the devis already stores is not re-judged.
    const inputRefusal = lineInputRefusal(payload, bookingLines.getStoredTypedCounts(numId), existing);
    if (inputRefusal) return { ...inputRefusal, status: 400 };
    const property = database.prepare('SELECT * FROM read_properties WHERE id = ?').get(Number(payload.propertyId || existing.propertyId));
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
        .prepare('SELECT optionId FROM read_reservation_options WHERE reservationId = ?')
        .all(numId)
        .map((r) => Number(r.optionId)),
      submittedOptionIds: (payload.selectedOptions || []).map((o) => Number(o.optionId)),
      defaultsModel: propertyOptionDefaultsModel.buildModel(database),
    });
    // Multi-property-stays rules 17, 28 — on a composed devis the guard is per property: each line's own property decides what it includes.
    const restoredIncludedLines = payload.stayComposition && ['multi', 'privatization'].includes(payload.stayCompositionMode)
      ? carriedIncludedServicesToRestore({
        leadPropertyId: Number(payload.propertyId || existing.propertyId),
        carriedLines: database.prepare('SELECT optionId, propertyId, COALESCE(stayWide, 0) AS stayWide FROM read_reservation_options WHERE reservationId = ?').all(numId),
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
        // specs/payments/quote-installments-switch.md rules 2-3 — an absent field keeps the stored choice, a present one replaces it.
        quoteInstallmentsOffered: payload.quoteInstallmentsOffered === undefined ? (existing.quoteInstallmentsOffered ?? null) : storedSwitchOf(payload.quoteInstallmentsOffered),
        quoteInstallmentsCount: payload.quoteInstallmentsCount === undefined ? (existing.quoteInstallmentsCount ?? null) : storedCountOf(payload.quoteInstallmentsCount),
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
      reservationWrites.updateDevisFields(database, names.map((n) => `${n} = ?`).join(', '), ...names.map((name) => columns[name]), numId);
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
  // The engine's own condition (rule 26 reading R36b L1): the delay of the logement the converted stay is on now.
  // Rule 34 of domain-privatization — a composed stay's delay is its plugin's, as everywhere the schedule is read.
  function holdsPromise(devisRow, stay) {
    const lead = database.prepare('SELECT balanceDaysBefore FROM read_properties WHERE id = ?').get(stay.propertyId) || {};
    const property = stayScheduleSettings(database, { id: devisRow.convertedReservationId }, lead);
    return devisPromiseHeld({ devisPromise: devisRow, balanceDaysBefore: property.balanceDaysBefore });
  }

  function removeRefusal(id) {
    const existing = database.prepare(`SELECT id, convertedReservationId, platform, startDate, validUntil, depositAmount
      FROM read_reservations WHERE id = ? AND kind = 'devis'`).get(Number(id));
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    // The CGV acceptance of a converted request lives on this row and is the stay's proof
    // (specs/reservations/terms-acceptance-record.md rule 29): deleting the devis would cascade it away.
    if (existing.convertedReservationId && database.prepare('SELECT 1 FROM read_terms_acceptances WHERE reservationId = ?').get(existing.id)) {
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
      ? database.prepare("SELECT propertyId FROM read_reservations WHERE id = ? AND kind NOT IN ('devis', 'cancelled')").get(existing.convertedReservationId)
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
    reservationWrites.deleteReservationsByIdAndKind(database, Number(id));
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

  Object.assign(ctx, {
    createModel, findById, update, withCreationDefaults, closedDatesRefusal, propertyIdsOfStay, everyProperty, NO_SESSIONS_ON_DEVIS, hasPlacedSessions,
  });
  Object.assign(ctx, buildDevisHistory(ctx), buildDevisSchedule(ctx), buildDevisQuote(ctx), buildDevisPublicRequest(ctx), buildDevisConversion(ctx));
  const {
    snapshotFromDb, computeAuditChanges, addHistoryEntry, getHistory,
    validUntilOf, readQuoteValidityDays, readDepositEnabled, resolvePaymentSchedule, restoreSinglePayments, normalizeChannelOf, normalizeLegacyChannels,
    recordOfferSnapshot, ensureOfferSnapshot, enrichDevis,
    computeQuote, recomputeQuote, previewExtension, extend,
    retireStaleLinks, retireLinks, updateFromPublicRequest, appendPublicMessage, markOperatorSeen, purgePublicRequest,
    convertToReservation, convertToDevisLockedReason, convertFromReservation,
  } = ctx;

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
