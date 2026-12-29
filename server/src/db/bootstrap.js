/**
 * The database bootstrap: replays `schema.sql`, the whole schema, then runs the seeds and the boot migrations of the changes
 * made since the last release the instance has installed, once per handle (specs/tech/architecture-boundaries.md rule 8,
 * specs/tech/migrations-baseline.md). `database.js` only opens the handle; every entry point (`index.js`, the scheduled-passes
 * runner, `server/scripts/`, the test preload) calls `bootstrap(db)` before any other work, so a module that prepares a
 * statement at load time finds its tables.
 *
 * The only GuestFlow database that exists is production, so a boot migration is pruned once production has run it: this
 * version carries none of the releases up to v4.32.0, and refuses a database that has not recorded every migration of that release (`db/releaseFloor.js`, `refuseOlderDatabase`).
 */
const fs = require('fs');
const path = require('path');
const { raiseSchemaFloor } = require('./schemaFloor');
const { RELEASE_MIGRATIONS, missingReleaseMigrations } = require('./releaseFloor');

const baselineSeeds = require('../migrations/steps/baselineSeeds');
const sinceInstalledRelease = require('../migrations/steps/sinceInstalledRelease');
const everyBootRepairs = require('../migrations/steps/everyBootRepairs');

/**
 * The seeds first (they make the rows the migrations of the later releases read), then those migrations, oldest first, then the
 * repairs that run at every boot.
 */
const STEPS = [baselineSeeds, sinceInstalledRelease, everyBootRepairs];

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

const OLDER_DATABASE_MESSAGE = 'Database older than v4.32.0: install v4.32.0 first, then this version.';

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** True when the file holds no GuestFlow table yet: its first boot. */
const isFreshDatabase = (db) => !hasTable(db, 'reservations');

/**
 * A database that has core tables but lacks a migration v4.32.0 recorded was left by an older release: none of the migrations that
 * would bring it up to date ships any more, so booting it would run on a schema this code does not expect. The refusal lists
 * the missing names (`db/releaseFloor.js`).
 */
function refuseOlderDatabase(db) {
  if (isFreshDatabase(db)) return;
  const missing = missingReleaseMigrations(db);
  if (missing.length) throw new Error(`${OLDER_DATABASE_MESSAGE} Missing migrations: ${missing.join(', ')}.`);
}

/**
 * Brings `db` up to the current schema and installs the handle-level helpers. Idempotent per handle: a second call
 * in the same process is a no-op. A failure leaves the handle un-bootstrapped, so the caller may not use it.
 * @param {import('better-sqlite3').Database} db
 * @returns {import('better-sqlite3').Database} the same handle
 */
const bootstrapped = new WeakSet();

function bootstrap(db) {
  if (bootstrapped.has(db)) return db;
  bootstrapped.add(db);
  try {
    refuseOlderDatabase(db);
    const fresh = isFreshDatabase(db);
    // Before the schema and the migrations: SQLite refuses a table rebuild or a column drop on a table a view reads (specs/tech/owner-read-views.md rule 4).
    require('./readViews').dropReadViews(db);
    db.exec(SCHEMA_SQL);
    if (fresh) {
      // A database born here starts at the schema floor and the v4.32.0 names of the releases it never ran.
      const record = db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)');
      for (const name of RELEASE_MIGRATIONS) record.run(name);
      raiseSchemaFloor(db, '4.2.0');
    }
    for (const step of STEPS) step.run(db, { fresh });

    // See specs/tech/db-hygiene-quick-wins.md and utils/dbHygiene.js for the contract.
    require('./dbHygiene').applyHygiene(db);
    // Which stays a request wrote, for the open fiche (specs/reservations/reservation-fiche-concurrency.md rule 6).
    require('../domains/reservations/utils/stayWriteTrail').install(db);
    // One compiled statement per SQL text (pricing-components rule 48, handle-wide since loop t19). Last: over every prepare wrapper.
    require('../shared/statementCache').install(db);
    // The views the owners publish for the other domains to read (specs/tech/owner-read-views.md rule 4): created last, after the schema and every boot migration.
    require('./readViews').createReadViews(db);
    require('./readViews').compileReadViews(db);
  } catch (err) {
    bootstrapped.delete(db);
    throw err;
  }
  return db;
}

module.exports = { bootstrap, STEPS, OLDER_DATABASE_MESSAGE };

// The ports of the domains below finance, wired here, a composition root (specs/tech/architecture-boundaries.md rule 3). Lazy, so
// requiring this file loads no domain model.
// The settlements model a reservations write keeps in step, built once per database (it caches whether the tables exist).
const settlementsModels = new WeakMap();
function settlementsModelOf(database) {
  if (!settlementsModels.has(database)) settlementsModels.set(database, require('../domains/payments/models/paymentSettlementsModel').buildModel(database));
  return settlementsModels.get(database);
}

// The refund obligations model of a database: built per call, as its callers always did (it reads whether its table exists).
const refundObligationsModelOf = (database) => require('../domains/finance/models/refundObligationsModel').buildModel(database);

// The gated mails of a paid link (the confirmation and the online balance receipt), built once on the default database: the balance
// receipt keeps the set of stays it is sending to, so two payments settling one stay at once must reach the same sender.
let paidLinkSenders = null;
function paidLinkMailSenders() {
  if (!paidLinkSenders) {
    const { buildGatedConfirmationSender, buildGatedStayMailSender } = require('../domains/reservations/utils/reservationEmailSender');
    const shared = {
      database: require('../database'),
      templatesModel: require('../domains/emails/models/emailTemplatesModel'),
      logModel: require('../domains/emails/models/emailLogModel'),
      settingsModel: require('../domains/settings/models/settingsModel'),
      emailServiceFactory: require('../domains/settings/utils/emailService').createEmailService,
      queueModel: require('../domains/emails/models/emailManualQueueModel'),
    };
    const failure = (what) => (err) => console.error(`[payments] could not ${what}:`, err && err.message ? err.message : err);
    paidLinkSenders = {
      confirmation: buildGatedConfirmationSender({ ...shared, onQueueError: failure('queue the confirmation email') }),
      balance: buildGatedStayMailSender({ ...shared, stableKey: 'balance_received', onQueueError: failure('send or queue the balance receipt') }),
    };
  }
  return paidLinkSenders;
}

// The reservations model on a database other than the application's (the poll and webhook effects bring theirs): built on each
// call, as before, so it reads the schema of that handle as it stands.
function reservationsModelOn(handle) {
  const model = require('../domains/reservations/models/reservationsModel');
  return handle === require('../database') ? model : model.create(handle);
}

function wirePorts() {
  require('../domains/reservations/ports/stayFacade').wire({
    getRow: (id) => require('../domains/reservations/models/reservationsModel').getRow(id),
    getByIdWithDetails: (id) => require('../domains/reservations/models/reservationsModel').getByIdWithDetails(id),
    getPropertyCapacity: (propertyId) => require('../domains/reservations/models/reservationsModel').getPropertyCapacity(propertyId),
    extrasCarvedOut: (id) => require('../domains/reservations/models/reservationsModel').extrasCarvedOut(id),
    addHistoryEntry: (...args) => require('../domains/reservations/models/reservationsModel').addHistoryEntry(...args),
    settleMidStayNote: (id, options) => require('../domains/reservations/models/reservationsModel').settleMidStayNote(id, options),
    buildArrivalComplementDetail: (id, options) => require('../domains/reservations/models/reservationsModel').buildArrivalComplementDetail(id, options),
    installmentRestLinesOf: (...args) => require('../domains/reservations/models/reservationsModel').installmentRestLinesOf(...args),
    resolveArrivalExtrasBaseline: (id) => require('../domains/reservations/models/reservationsModel').resolveArrivalExtrasBaseline(id),
    peekArrivalExtrasBaseline: (id) => require('../domains/reservations/models/reservationsModel').peekArrivalExtrasBaseline(id),
    getRowIn: (handle, id) => reservationsModelOn(handle).getRow(id),
    releaseStayBucketIn: (handle, id, bucket) => reservationsModelOn(handle).releaseStayBucket(id, bucket),
    releaseComplementBucketIn: (handle, id) => reservationsModelOn(handle).releaseComplementBucket(id),
    captureArrivalExtrasBaselineIn: (handle, id) => reservationsModelOn(handle).captureArrivalExtrasBaseline(id),
    addHistoryEntryIn: (handle, ...args) => reservationsModelOn(handle).addHistoryEntry(...args),
    performUpdate: (...args) => require('../domains/reservations/controllers/reservationsController').performUpdate(...args),
  });
  require('../domains/settings/ports/vatRegime').wire({
    inForce: (db) => require('../domains/finance/models/vatRegimeModel').inForce(db),
    inForceBlock: (db) => require('../domains/finance/models/vatRegimeModel').inForceBlock(db),
    setMentionInForce: (db, mention) => require('../domains/finance/models/vatRegimeModel').setMentionInForce(db, mention),
    forRow: (db, row) => require('../domains/finance/models/vatRegimeModel').forRow(db, row),
    editRateInForce: (db, rate) => require('../domains/finance/models/vatRegimeSwitchModel').editRateInForce(db, rate),
    deactivateAfterCommit: (links) => require('../domains/finance/models/vatRegimeSwitchModel').deactivateAfterCommit(links),
  });
  require('../domains/clients/ports/paymentLinks').wire({
    deactivateOpenLinksBeforeDelete: (rowIds) => require('../domains/payments/utils/paymentLinkDeactivation')
      .deactivateOpenLinksBeforeDelete(rowIds, { paymentLinksModel: require('../domains/payments/models/paymentLinksModel') }),
    findPaymentLinksPaid: (...args) => require('../domains/payments/models/clientPaymentReadsModel').findPaymentLinksPaid(...args),
    findPaidInstallments: (...args) => require('../domains/payments/models/clientPaymentReadsModel').findPaidInstallments(...args),
  });
  // The registry is wired here too, lazily, so an entry point that never loads the plugin host still reads the real
  // registry instead of the port's empty default (support-session policy reads it).
  require('../domains/settings/ports/pluginHost').wire({
    registry: {
      all: () => require('../plugins/sdk/registry').all(),
      get: (id) => require('../plugins/sdk/registry').get(id),
      isLive: (id) => require('../plugins/sdk/registry').isLive(id),
    },
    emit: (name, payload) => require('../plugins/sdk/eventBus').emit(name, payload),
    dispatch: (name, payload) => require('../plugins/sdk/eventBus').dispatch(name, payload),
    editorTokens: () => require('../plugins/sdk/eventBus').editorTokens(),
    financeActivityList: (window) => require('../plugins/hostSupport/pluginFinanceActivity').list(window),
    clientPurchases: (args) => require('../plugins/hostSupport/pluginClientLinks').purchases(args),
    clientMerge: (args) => require('../plugins/hostSupport/pluginClientLinks').merge(args),
    emailContext: (reservationId) => require('../plugins/sdk/eventBus').emailContext(reservationId),
    resourceHolds: (query) => require('../plugins/sdk/coreServices').resourceHolds(query),
  });
  require('../domains/finance/ports/calendar').wire({
    getPayoutDueDaysIn: (db, platform) => require('../domains/calendar/models/platformsModel').readPayoutDueDaysIn(db, platform),
    getTouristTaxCollection: (platform) => require('../domains/calendar/models/platformsModel').getTouristTaxCollection(platform),
    findForStay: (platform) => require('../domains/calendar/models/platformsModel').findForStay(platform),
    listClosures: (...args) => require('../domains/calendar/models/financeCalendarReadsModel').listClosures(...args),
    listPaceCancellations: (...args) => require('../domains/calendar/models/financeCalendarReadsModel').listPaceCancellations(...args),
    listPaceCancellationDays: (...args) => require('../domains/calendar/models/financeCalendarReadsModel').listPaceCancellationDays(...args),
    prepareIcalLabelOfKey: (...args) => require('../domains/calendar/models/financeCalendarReadsModel').prepareIcalLabelOfKey(...args),
    platformCollectsSql: (...args) => require('../domains/calendar/models/financeCalendarReadsModel').platformCollectsSql(...args),
  });
  require('../domains/emails/ports/calendar').wire({
    reservationRow: (...args) => require('../domains/calendar/models/emailCalendarReadsModel').reservationRow(...args),
  });
  require('../domains/pricing/ports/calendar').wire({
    listDirectPlatformNames: (...args) => require('../domains/calendar/models/pricingCalendarReadsModel').listDirectPlatformNames(...args),
    weRemitPlatformSql: (...args) => require('../domains/calendar/models/pricingCalendarReadsModel').weRemitPlatformSql(...args),
    taxOnArrivalPlatformSql: (...args) => require('../domains/calendar/models/pricingCalendarReadsModel').taxOnArrivalPlatformSql(...args),
  });
  require('../domains/emails/ports/devis').wire({
    findDevisById: (devisId) => require('../domains/devis/models/devisModel').findById(devisId),
    recomputeQuote: (devisId) => require('../domains/devis/models/devisModel').recomputeQuote(devisId),
    generateDevisPdf: (devis, settings, quote) => require('../domains/devis/utils/devisPdf').generateDevisPdf(devis, settings, quote),
    recordOfferSnapshot: (devisId) => require('../domains/devis/models/devisModel').recordOfferSnapshot(devisId),
    retireLinks: (devisId, links) => require('../domains/devis/models/devisModel').retireLinks(devisId, links),
    markOperatorSeen: (reservationId) => require('../domains/devis/models/devisModel').markOperatorSeen(reservationId),
    markSent: (devisId, status = 'sent') => require('../domains/devis/models/devisModel').updateStatus(devisId, status),
  });
  require('../domains/devis/ports/calendar').wire({
    findCoveringClosureOn: (db, propertyId, start, end) => require('../domains/calendar/models/establishmentClosuresModel').create(db).findCoveringClosure(propertyId, start, end),
  });
  require('../domains/catalogue/ports/calendar').wire({
    colorMap: (db) => require('../domains/calendar/models/platformsModel').create(db).colorMap(),
    listAll: (db) => require('../domains/calendar/models/platformsModel').create(db).listAll(),
    directChannelNames: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').directChannelNames(...args),
    choreFreeChannelRows: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').choreFreeChannelRows(...args),
    babyBedFreeChannelRows: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').babyBedFreeChannelRows(...args),
    guestContactRows: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').guestContactRows(...args),
    taxRowByName: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').taxRowByName(...args),
    taxRowByIcalSource: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').taxRowByIcalSource(...args),
    listActiveIcalSourceColors: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').listActiveIcalSourceColors(...args),
    listClosureRangesOfProperty: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').listClosureRangesOfProperty(...args),
    listIcalSourcesOfProperty: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').listIcalSourcesOfProperty(...args),
    listPlatformIdsAndNames: (...args) => require('../domains/calendar/models/catalogueCalendarReadsModel').listPlatformIdsAndNames(...args),
  });
  require('../domains/catalogue/ports/devis').wire({
    restoreSinglePayments: (db, filter) => require('../domains/devis/models/devisModel').buildModel(db).restoreSinglePayments(filter),
  });
  require('../domains/catalogue/ports/emails').wire({
    englishValues: (db) => require('../domains/emails/models/translationsModel').create(db).valuesFor('en'),
    optionKey: (id, field) => require('../domains/emails/utils/translationCollector').optionKey(id, field),
    resourceKey: (id) => require('../domains/emails/utils/translationCollector').resourceKey(id),
    tokenError: (field, text, allowed) => require('../domains/emails/utils/templateTokens').tokenError(field, text, allowed),
    lengthError: (...args) => require('../domains/emails/utils/templateTokens').lengthError(...args),
    resourceBookedTokens: () => require('../domains/reservations/utils/stayTextCatalogue').RESOURCE_BOOKED,
  });
  require('../domains/catalogue/ports/externalArticle').wire({
    validate: (body, context) => require('../domains/payments/utils/externalArticleFields').validate(body, context),
    persist: (kind, id, body) => require('../domains/payments/utils/externalArticleFields').persist(kind, id, body),
  });
  require('../domains/catalogue/ports/pricing').wire({
    normalizeDateRanges: (...args) => require('../domains/pricing/utils/pricing').normalizeDateRanges(...args),
    getBoundsFromDateRanges: (...args) => require('../domains/pricing/utils/pricing').getBoundsFromDateRanges(...args),
    parseRuleDateRanges: (...args) => require('../domains/pricing/utils/pricing').parseRuleDateRanges(...args),
    addDaysToIsoDate: (...args) => require('../domains/pricing/utils/pricing').addDaysToIsoDate(...args),
    normalizeProgressiveTiers: (...args) => require('../domains/pricing/utils/pricing').normalizeProgressiveTiers(...args),
    buildProgressivePreview: (...args) => require('../domains/pricing/utils/pricing').buildProgressivePreview(...args),
    grossFromNet: (...args) => require('../domains/pricing/utils/pricing/platformPrice').grossFromNet(...args),
    settingsProvider: (db) => require('../domains/reservations/ports/settingsProvider').create(db),
  });
  require('../domains/catalogue/ports/reservations').wire({
    toReceptionPropertyList: (properties) => require('../domains/reservations/utils/receptionView').toReceptionPropertyList(properties),
    strictestMinNights: (db, arrival, ids) => require('../domains/reservations/utils/strictestMinNights').strictestMinNights(db, arrival, ids),
    dropInsurance: (db, rows) => require('../domains/reservations/utils/insuranceOffer').dropInsurance(db, rows),
    lockedResourceLines: (db, bookingId) => require('../domains/reservations/models/bookingLinesModel').buildModel(db).getPricingSnapshot(bookingId).lockedResourceLines,
    findBabyBedsOfStay: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').findBabyBedsOfStay(...args),
    findOptionLineOfStay: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').findOptionLineOfStay(...args),
    isUnpaidReservation: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').isUnpaidReservation(...args),
    isStoredReservationBeforeArrival: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').isStoredReservationBeforeArrival(...args),
    listClientIdsOfProperty: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').listClientIdsOfProperty(...args),
    listStoredResourceLines: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').listStoredResourceLines(...args),
    listSessionsOfStaysUsingResource: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').listSessionsOfStaysUsingResource(...args),
    listStoredSessionsOfStay: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').listStoredSessionsOfStay(...args),
    listStaysUsingResource: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').listStaysUsingResource(...args),
    listCotsHeldRows: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').listCotsHeldRows(...args),
    listResourceHeldRows: (...args) => require('../domains/reservations/models/catalogueStayReadsModel').listResourceHeldRows(...args),
    prepareBreakfastReads: (db) => require('../domains/reservations/models/breakfastStayReadsModel').prepareBreakfastReads(db),
  });
  require('../domains/reservations/ports/calendar').wire({
    findForStay: (platform) => require('../domains/calendar/models/platformsModel').findForStay(platform),
    getTouristTaxCollection: (platform) => require('../domains/calendar/models/platformsModel').getTouristTaxCollection(platform),
    getDepositMode: (platform) => require('../domains/calendar/models/platformsModel').getDepositMode(platform),
    getPayoutDueDays: (platform) => require('../domains/calendar/models/platformsModel').getPayoutDueDays(platform),
    closuresList: (query) => require('../domains/calendar/models/establishmentClosuresModel').list(query),
    expandClosuresToDates: (closures, range) => require('../domains/calendar/models/establishmentClosuresModel').expandClosuresToDates(closures, range),
    findCoveringClosure: (propertyId, start, end) => require('../domains/calendar/models/establishmentClosuresModel').findCoveringClosure(propertyId, start, end),
    findCoveringClosureOn: (db, propertyId, start, end) => require('../domains/calendar/models/establishmentClosuresModel').create(db).findCoveringClosure(propertyId, start, end),
    closeAmountsEntry: (db, reservationId) => require('../domains/calendar/models/icalDateDriftModel').closeAmountsEntry(db, reservationId),
    claimDatesTakenNotice: (...args) => require('../domains/calendar/models/datesTakenNoticesModel').claimNotice(...args),
    markDatesTakenNoticeSent: (...args) => require('../domains/calendar/models/datesTakenNoticesModel').markNoticeSent(...args),
    markDatesTakenNoticeNotSent: (...args) => require('../domains/calendar/models/datesTakenNoticesModel').markNoticeNotSent(...args),
    acknowledgeDatesTakenNotice: (...args) => require('../domains/calendar/models/datesTakenNoticesModel').acknowledgeNotice(...args),
    findPlatformCommission: (...args) => require('../domains/calendar/models/stayCalendarReadsModel').findPlatformCommission(...args),
    findPlatforms: (...args) => require('../domains/calendar/models/stayCalendarReadsModel').findPlatforms(...args),
    listingOfReservation: (...args) => require('../domains/calendar/models/stayCalendarReadsModel').listingOfReservation(...args),
    findDatesTakenNoticesByReservationIdAndConvertedReservationId: (...args) => require('../domains/calendar/models/stayCalendarReadsModel').findDatesTakenNoticesByReservationIdAndConvertedReservationId(...args),
    listDatesTakenNoticesByAcknowledgedAtAndKind: (...args) => require('../domains/calendar/models/stayCalendarReadsModel').listDatesTakenNoticesByAcknowledgedAtAndKind(...args),
    listNewReservationRows: (...args) => require('../domains/calendar/models/stayCalendarReadsModel').listNewReservationRows(...args),
  });
  require('../domains/reservations/ports/emails').wire({
    buildContext: (args) => require('../domains/emails/utils/emailContextBuilder').buildContext(args),
    attachEnglishNames: (db, lists) => require('../domains/emails/utils/translationResolver').attachEnglishNames(db, lists),
    cancellationKeptForEmail: (db, reservation) => require('../domains/emails/utils/cancellationKeptForEmail').cancellationKeptForEmail(db, reservation),
    stableKeyAutoSends: (templatesModel, stableKey) => require('../domains/emails/utils/autoSendPolicy').stableKeyAutoSends(templatesModel, stableKey),
    autoSendExceptions: () => require('../domains/emails/utils/autoSendPolicy').autoSendExceptions(),
    sendSequenceMail: (deps, plan, opts) => require('../domains/emails/utils/guestEmailSequenceRunner').sendSequenceMail({
      ...deps,
      ledger: deps.ledger || require('../domains/emails/models/guestEmailSendsModel'),
      preferences: deps.preferences || require('../domains/emails/models/emailPreferencesModel'),
    }, plan, opts),
    sendReservationTemplateEmail: (args) => require('../domains/reservations/utils/reservationEmailSender').sendReservationTemplateEmail({
      ...args,
      templatesModel: args.templatesModel || require('../domains/emails/models/emailTemplatesModel'),
      logModel: args.logModel || require('../domains/emails/models/emailLogModel'),
    }),
    guestEmailMessage: (args) => require('../domains/emails/utils/guestEmailHtml').guestEmailMessage(args),
    houseVars: (settings) => require('../domains/emails/utils/outsideMailTemplates').houseVars(settings),
    mapLinkOf: (...args) => require('../domains/emails/utils/stayContentContext').mapLinkOf(...args),
    sendToOperators: (preference, payload) => require('../domains/emails/utils/pushService').sendToPref(preference, payload),
    stayTexts: (db, propertyId) => require('../domains/emails/models/stayTextsModel').buildModel(db).forContext(propertyId),
    listMentions: (db) => require('../domains/emails/models/emailMentionsModel').buildModel(db).list(),
    mentionsConfirmationOrder: (db) => require('../domains/emails/models/emailMentionsModel').buildModel(db).confirmationOrder(),
    findEmailTemplatesByStableKey: (...args) => require('../domains/emails/models/stayEmailReadsModel').findEmailTemplatesByStableKey(...args),
    findEmailLogByReservationIdAndOccurrenceKey: (...args) => require('../domains/emails/models/stayEmailReadsModel').findEmailLogByReservationIdAndOccurrenceKey(...args),
    listPaymentDeadlineCandidates: (...args) => require('../domains/emails/models/stayEmailReadsModel').listPaymentDeadlineCandidates(...args),
  });
  require('../domains/reservations/ports/devis').wire({
    convertToDevisLockedReason: (reservationId) => require('../domains/devis/models/devisModel').convertToDevisLockedReason(reservationId),
  });
  require('../domains/reservations/ports/payments').wire({
    captureContribsOnFlip: (...args) => require('../domains/payments/utils/forceItemContribsCapture').captureContribsOnFlip(...args),
    captureBucketSplit: (...args) => require('../domains/payments/utils/forceItemContribsCapture').captureBucketSplit(...args),
    clearContribsOnUnflip: (...args) => require('../domains/payments/utils/forceItemContribsCapture').clearContribsOnUnflip(...args),
    newOverrideRefusal: (...args) => require('../domains/payments/utils/installmentOverrideGuard').newOverrideRefusal(...args),
    computeInstallmentPaidSplit: (...args) => require('../domains/payments/utils/installmentPaidSplit').computeInstallmentPaidSplit(...args),
    planBaseCents: (...args) => require('../domains/payments/utils/installmentPaidSplit').planBaseCents(...args),
    parsePaidSplit: (...args) => require('../domains/payments/utils/installmentPaidSplit').parsePaidSplit(...args),
    recordInstallmentPayment: (...args) => require('../domains/payments/utils/installmentPayment').recordInstallmentPayment(...args),
    readInstallmentSummary: (...args) => require('../domains/payments/utils/installmentSummary').readInstallmentSummary(...args),
    readPlanTaxBooks: (...args) => require('../domains/payments/utils/installmentSummary').readPlanTaxBooks(...args),
    installmentPlanFor: (...args) => require('../domains/payments/controllers/installmentsController').planFor(...args),
    markInstallmentPaid: (...args) => require('../domains/payments/controllers/installmentsController').markPaid(...args),
    installmentPlanClaimOf: (...args) => require('../domains/payments/controllers/installmentsController').planClaimOf(...args),
    installmentPlatformChangeRefusal: (...args) => require('../domains/payments/controllers/installmentsController').platformChangeRefusal(...args),
    retireChangedInstallmentLinks: (...args) => require('../domains/payments/controllers/installmentsController').retireChangedLinks(...args),
    syncInstallmentsAfterSave: (...args) => require('../domains/payments/controllers/installmentsController').syncAfterSave(...args),
    putInstallments: (...args) => require('../domains/payments/controllers/installmentsController').put(...args),
    removeInstallments: (...args) => require('../domains/payments/controllers/installmentsController').remove(...args),
    listInstallmentsIn: (database, reservationId) => require('../domains/payments/models/installmentsModel').buildModel(database).listFor(reservationId),
    listInstallmentsFor: (...args) => require('../domains/payments/models/installmentsModel').listFor(...args),
    installmentPaidSplitOf: (...args) => require('../domains/payments/models/installmentsModel').paidSplitOf(...args),
    beginPaidLines: (...args) => require('../domains/payments/utils/paidLineJudgment').begin(...args),
    notesOnKey: (...args) => require('../domains/payments/utils/paidLineJudgment').notesOnKey(...args),
    owedBackByKey: (...args) => require('../domains/payments/utils/paidLineJudgment').owedBackByKey(...args),
    paidLineWayBack: (...args) => require('../domains/payments/utils/paidLineJudgment').wayBack(...args),
    paidCustomKeys: (...args) => require('../domains/payments/utils/paidLineJudgment').paidCustomKeys(...args),
    noteExcessCents: (...args) => require('../domains/payments/utils/paidLineJudgment').noteExcessCents(...args),
    platformComplementClaims: (...args) => require('../domains/payments/utils/paidLineJudgment').platformComplementClaims(...args),
    refundedLoweredLines: (...args) => require('../domains/payments/utils/paidLineJudgment').refundedLoweredLines(...args),
    refundedLoweredCents: (...args) => require('../domains/payments/utils/paidLineJudgment').refundedLoweredCents(...args),
    settledLoweredCents: (...args) => require('../domains/payments/utils/paidLineJudgment').settledLoweredCents(...args),
    labelTakenRefusal: (...args) => require('../domains/payments/utils/paidLineJudgment').labelTakenRefusal(...args),
    paidLineRenameRefusal: (...args) => require('../domains/payments/utils/paidLineJudgment').paidLineRenameRefusal(...args),
    syncStayAllocations: (...args) => require('../domains/payments/utils/paymentAllocationsSync').syncStay(...args),
    flushDirtyAllocations: (...args) => require('../domains/payments/utils/paymentAllocationsSync').flushDirty(...args),
    lineRefsByKey: (...args) => require('../domains/payments/utils/paymentAllocationsSync').lineRefsByKey(...args),
    taxRoutedToComplement: (...args) => require('../domains/payments/utils/paymentAllocationsSync').taxRoutedToComplement(...args),
    checkConflict: (...args) => require('../domains/payments/utils/paymentEffectDeps').checkConflict(...args),
    deactivateAbandonedLinks: (links) => require('../domains/payments/utils/paymentLinkDeactivation').deactivateAbandonedLinks(links, { paymentLinksModel: require('../domains/payments/models/paymentLinksModel') }),
    deactivateOpenLinksBeforeDelete: (reservationIds) => require('../domains/payments/utils/paymentLinkDeactivation').deactivateOpenLinksBeforeDelete(reservationIds, { paymentLinksModel: require('../domains/payments/models/paymentLinksModel') }),
    withdrawLinksOverlapping: (...args) => require('../domains/payments/utils/paymentLinkLifecycle').withdrawLinksOverlapping(...args),
    withdrawSupersededLinks: (...args) => require('../domains/payments/utils/paymentLinkLifecycle').withdrawSupersededLinks(...args),
    updateLinkStatus: (...args) => require('../domains/payments/models/paymentLinksModel').updateStatus(...args),
    retireSettledLinksIn: (database) => require('../domains/payments/models/paymentLinksModel').buildModel(database).retireSettled(),
    retireSettledLinks: (...args) => require('../domains/payments/models/paymentLinksModel').retireSettled(...args),
    listLinksForStay: (...args) => require('../domains/payments/models/paymentLinksModel').listForStay(...args),
    listLinksForReservation: (...args) => require('../domains/payments/models/paymentLinksModel').listForReservation(...args),
    retireLinksForAmountChange: (...args) => require('../domains/payments/models/paymentLinksModel').retireForAmountChange(...args),
    stampNoticeJudged: (...args) => require('../domains/payments/models/paymentLinksModel').stampNoticeJudged(...args),
    retireOpenLinkAsAmountChanged: (...args) => require('../domains/payments/models/paymentLinksModel').retireOpenLinkAsAmountChanged(...args),
    retireOpenLinkAsSettled: (...args) => require('../domains/payments/models/paymentLinksModel').retireOpenLinkAsSettled(...args),
    retryLinkCancellation: (provider, linkId) => require('../domains/payments/utils/paymentPollRunner').retryPendingCancellations({
      ...require('../domains/payments/utils/paymentEffectDeps').buildPaymentEffectDeps(), provider, only: linkId,
    }),
    activePaymentProvider: (...args) => require('../domains/payments/utils/paymentProviders').active(...args),
    declaredPaymentProvider: (...args) => require('../domains/payments/utils/paymentProviders').declared(...args),
    paymentProviderSummary: (...args) => require('../domains/payments/utils/paymentProviders').summary(...args),
    flippedParts: (...args) => require('../domains/payments/utils/paymentSettlementService').flippedParts(...args),
    prepareSettlement: (...args) => require('../domains/payments/utils/paymentSettlementService').prepareSettlement(...args),
    recordSettlement: (...args) => require('../domains/payments/utils/paymentSettlementService').record(...args),
    takeBackReconciledRefusal: (...args) => require('../domains/payments/utils/paymentSettlementService').takeBackReconciledRefusal(...args),
    settlementToCents: (...args) => require('../domains/payments/utils/paymentSettlementService').toCents(...args),
    collectRemainder: (...args) => require('../domains/payments/controllers/paymentSettlementsController').collectRemainder(...args),
    modifySettlement: (...args) => require('../domains/payments/controllers/paymentSettlementsController').modify(...args),
    projectedSettlementAggregates: (...args) => require('../domains/payments/models/paymentSettlementsModel').projectedAggregates(...args),
    listSettlementsIn: (database, targetId) => require('../domains/payments/models/paymentSettlementsModel').buildModel(database).listFor(targetId),
    syncSettlementsIn: (database, reservationId) => settlementsModelOf(database).sync(reservationId),
    listSettlementsFor: (...args) => require('../domains/payments/models/paymentSettlementsModel').listFor(...args),
    listSettlementsForTarget: (...args) => require('../domains/payments/models/paymentSettlementsModel').listForTarget(...args),
    syncSettlements: (...args) => require('../domains/payments/models/paymentSettlementsModel').sync(...args),
    decorateLedger: (...args) => require('../domains/payments/utils/pluginLedgerTranches').decorateLedger(...args),
    isUnsettledPayment: (...args) => require('../domains/payments/utils/withdrawnPayments').isUnsettled(...args),
    stayIsReadOnly: (...args) => require('../domains/payments/utils/withdrawnPayments').stayIsReadOnly(...args),
    listInstallmentPaidSplitRows: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listInstallmentPaidSplitRows(...args),
    listPaymentLinksByCancelReasonAndReservationId: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listPaymentLinksByCancelReasonAndReservationId(...args),
    listPaymentLinksByStatusAndCancelReason: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listPaymentLinksByStatusAndCancelReason(...args),
    listPaymentAllocationsByDocumentRef: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listPaymentAllocationsByDocumentRef(...args),
    listPaymentAllocationsByDocumentRefAndLineRef: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listPaymentAllocationsByDocumentRefAndLineRef(...args),
    listPaymentSettlementsByReservationIdAndId: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listPaymentSettlementsByReservationIdAndId(...args),
    findReservationInstallmentsByIdAndReservationId: (...args) => require('../domains/payments/models/stayPaymentReadsModel').findReservationInstallmentsByIdAndReservationId(...args),
    listPaymentSettlementMethodsByReservationId: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listPaymentSettlementMethodsByReservationId(...args),
    listReservationInstallmentNumbersByReservationId: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listReservationInstallmentNumbersByReservationId(...args),
    listOpenDepositLinksOfStay: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listOpenDepositLinksOfStay(...args),
    listOpenInstallmentDepositLinks: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listOpenInstallmentDepositLinks(...args),
    listVatExternalRates: (...args) => require('../domains/payments/models/stayPaymentReadsModel').listVatExternalRates(...args),
    paymentMoneyTerms: (...args) => require('../domains/payments/models/stayPaymentReadsModel').paymentMoneyTerms(...args),
  });
  require('../domains/reservations/ports/finance').wire({
    cashNoteExcessCents: (...args) => require('../domains/finance/utils/cashNoteExcess').cashNoteExcessCents(...args),
    commissionBookingSentence: (...args) => require('../domains/finance/utils/commissionBooking').commissionBookingSentence(...args),
    linkAmountCents: (...args) => require('../domains/finance/utils/ledgerLinks').linkAmountCents(...args),
    acompteHeldByLink: (...args) => require('../domains/finance/utils/ledgerLinks').acompteHeldByLink(...args),
    findPaidStaleLink: (...args) => require('../domains/finance/utils/ledgerLinks').findPaidStaleLink(...args),
    staleLinks: (...args) => require('../domains/finance/utils/ledgerLinks').staleLinks(...args),
    listPlatformPenalties: (...args) => require('../domains/finance/controllers/platformPenaltiesController').list(...args),
    previewPlatformPenalty: (...args) => require('../domains/finance/controllers/platformPenaltiesController').preview(...args),
    declarePlatformPenalty: (...args) => require('../domains/finance/controllers/platformPenaltiesController').declare(...args),
    removePlatformPenalty: (...args) => require('../domains/finance/controllers/platformPenaltiesController').remove(...args),
    platformPenaltiesFor: (...args) => require('../domains/finance/models/platformPenaltiesModel').listFor(...args),
    updatePlatformStatement: (...args) => require('../domains/finance/controllers/platformStatementController').update(...args),
    previewPlatformStatement: (...args) => require('../domains/finance/controllers/platformStatementController').preview(...args),
    overpaymentContext: (...args) => require('../domains/finance/models/refundInputModel').overpaymentContext(...args),
    postesLeft: (...args) => require('../domains/finance/models/refundInputModel').postesLeft(...args),
    closeRefundObligation: (...args) => require('../domains/finance/controllers/refundObligationsController').closeObligation(...args),
    refundObligationsReady: (...args) => require('../domains/finance/models/refundObligationsModel').ready(...args),
    listRefundObligations: (...args) => require('../domains/finance/models/refundObligationsModel').listFor(...args),
    openObligationAmountFor: (...args) => require('../domains/finance/models/refundObligationsModel').openAmountFor(...args),
    trimLoweredObligations: (...args) => require('../domains/finance/models/refundObligationsModel').trimLowered(...args),
    listRefunds: (...args) => require('../domains/finance/controllers/refundsController').list(...args),
    buildRefundRegister: (...args) => require('../domains/finance/controllers/refundsController').buildRegister(...args),
    addRefundRow: (...args) => require('../domains/finance/models/refundsModel').create(...args),
    listRefundsByReservation: (...args) => require('../domains/finance/models/refundsModel').listByReservation(...args),
    nettedRefundIds: (...args) => require('../domains/finance/models/refundsModel').nettedRefundIds(...args),
    withChequeBankDays: (...args) => require('../domains/finance/models/pendingChequesModel').withBankDays(...args),
    pendingChequesOfStay: (...args) => require('../domains/finance/models/pendingChequesModel').pendingOfStay(...args),
    refundTotalsByReservation: (...args) => require('../domains/finance/models/refundsModel').totalsByReservation(...args),
    refundTotalsIn: (database, reservationId) => require('../domains/finance/models/refundsModel').createModel(database).totalsByReservation(reservationId),
    overpaymentRefundedTtc: (...args) => require('../domains/finance/models/refundsModel').overpaymentRefundedTtc(...args),
    indemnityGivenBack: (...args) => require('../domains/finance/models/refundsModel').indemnityGivenBack(...args),
    vatRateForRow: (...args) => require('../domains/finance/models/vatRegimeModel').rateForRow(...args),
    createRefund: (...args) => require('../domains/finance/controllers/refundsController').create(...args),
    previewRefund: (...args) => require('../domains/finance/controllers/refundsController').preview(...args),
    removeRefund: (...args) => require('../domains/finance/controllers/refundsController').remove(...args),
    sumOpenLoweredObligations: (...args) => require('../domains/finance/models/stayFinanceReadsModel').sumOpenLoweredObligations(...args),
  });
  require('../plugins/hostSupport/bundledPlugins').wire({
    bundledModules: () => require('../plugins/index'),
  });
  require('../domains/payments/ports/finance').wire({
    listRefundsByReservation: (...args) => require('../domains/finance/models/refundsModel').listByReservation(...args),
    overpaymentRefundedTtcIn: (database, reservationId) => require('../domains/finance/models/refundsModel').createModel(database).overpaymentRefundedTtc(reservationId),
    overpaymentContext: (...args) => require('../domains/finance/models/refundInputModel').overpaymentContext(...args),
    refundObligationsReady: (...args) => require('../domains/finance/models/refundObligationsModel').ready(...args),
    trimLoweredObligations: (...args) => require('../domains/finance/models/refundObligationsModel').trimLowered(...args),
    refundObligationsReadyIn: (database) => refundObligationsModelOf(database).ready(),
    refundObligationForLinkIn: (database, linkId, origin) => refundObligationsModelOf(database).forLink(linkId, origin),
    openRefundObligationIn: (database, entry) => refundObligationsModelOf(database).open(entry),
    openThenSettleRefundObligationIn: (database, entry, by) => refundObligationsModelOf(database).openThenSettle(entry, by),
    linkAmountCents: (...args) => require('../domains/finance/utils/ledgerLinks').linkAmountCents(...args),
    acompteIsLinkMoney: (...args) => require('../domains/finance/utils/ledgerLinks').acompteIsLinkMoney(...args),
    bookPaidAfterAmountChange: (...args) => require('../domains/finance/utils/ledgerLinks').bookPaidAfterAmountChange(...args),
    inspectStaleLinks: (...args) => require('../domains/finance/utils/ledgerLinks').inspectStaleLinks(...args),
    heldPrepaidCents: (...args) => require('../domains/finance/utils/prepaidSources').heldCentsFor(...args),
    reclaimPrepaid: (...args) => require('../domains/finance/utils/prepaidSources').reclaimFor(...args),
    prepaidReductionCents: (...args) => require('../domains/finance/utils/prepaidSources').reductionCents(...args),
    reducePrepaidComponents: (...args) => require('../domains/finance/utils/prepaidSources').reduceComponents(...args),
    settlePrepaidAtConversion: (...args) => require('../domains/finance/utils/prepaidReceipts').settleAtConversion(...args),
    confirmPrepaidWithoutLink: (args) => require('../domains/finance/utils/prepaidReceipts').confirmWithoutLink({ ...args, devisModel: require('../domains/devis/models/devisModel') }),
    freezeReceiptLineSplits: (...args) => require('../domains/finance/utils/receiptLineSplits').freezeStay(...args),
    salesOfDocument: (...args) => require('../domains/finance/utils/accounting/standaloneDocuments').salesOfDocument(...args),
    findRefundObligationsByReservationIdAndOrigin: (...args) => require('../domains/finance/models/paymentFinanceReadsModel').findRefundObligationsByReservationIdAndOrigin(...args),
    listReservationRefundsByReservationIdAndMethod: (...args) => require('../domains/finance/models/paymentFinanceReadsModel').listReservationRefundsByReservationIdAndMethod(...args),
    listReservationRefundLinesByRefundId: (...args) => require('../domains/finance/models/paymentFinanceReadsModel').listReservationRefundLinesByRefundId(...args),
  });
  require('../domains/payments/ports/devis').wire({
    convertToReservation: (...args) => require('../domains/devis/models/devisModel').convertToReservation(...args),
    recomputeQuote: (...args) => require('../domains/devis/models/devisModel').recomputeQuote(...args),
    settleGonePromo: (...args) => require('../domains/devis/models/devisModel').settleGonePromo(...args),
    recordConfirmedByLink: (...args) => require('../domains/devis/utils/devisPaymentConfirmation').recordConfirmedByLink(...args),
    confirmDevisPayment: (...args) => require('../domains/devis/utils/devisPaymentConfirmation').confirmDevisPayment(...args),
    devisClientName: (...args) => require('../domains/devis/utils/devisPaymentConfirmation').clientNameOf(...args),
    upsertDevisTransferIn: (database, entry) => require('../domains/devis/models/devisPaymentEventsModel').buildModel(database).upsertTransfer(entry),
    fullPaymentCents: (deps, devisId, row) => require('../domains/devis/utils/devisQuote').fullPaymentCents({ ...deps, devisModel: require('../domains/devis/models/devisModel') }, devisId, row),
    fullPaymentComponents: (deps, devisId, row) => require('../domains/devis/utils/devisQuote').fullPaymentComponents({ ...deps, devisModel: require('../domains/devis/models/devisModel') }, devisId, row),
  });
  require('../domains/payments/ports/emails').wire({
    installmentNoticeKeys: () => require('../domains/emails/utils/defaultEmailTemplatesRegistry').INSTALLMENT_NOTICE_KEYS,
    templateAutoSends: (...args) => require('../domains/emails/utils/autoSendPolicy').templateAutoSends(...args),
    namesUsedOutside: (...args) => require('../domains/emails/utils/templateTokens').namesUsedOutside(...args),
    findTemplateByStableKey: (...args) => require('../domains/emails/models/emailTemplatesModel').findByStableKey(...args),
    sendReservationTemplateEmail: (args) => require('../domains/reservations/utils/reservationEmailSender').sendReservationTemplateEmail({
      templatesModel: require('../domains/emails/models/emailTemplatesModel'), logModel: require('../domains/emails/models/emailLogModel'), ...args,
    }),
    sendPaidConfirmation: (...args) => paidLinkMailSenders().confirmation(...args),
    sendBalanceReceived: (...args) => paidLinkMailSenders().balance(...args),
    notifyOperator: (...args) => require('../domains/emails/utils/notificationService').notifyOperator(...args),
    notifyBookingConflict: (...args) => require('../domains/emails/utils/notificationService').notifyBookingConflict(...args),
    notifyPaidAfterCancel: (...args) => require('../domains/emails/utils/notificationService').notifyPaidAfterCancel(...args),
    notifyDeactivationStuck: (...args) => require('../domains/emails/utils/notificationService').notifyDeactivationStuck(...args),
    notifyPaymentInFlight: (...args) => require('../domains/emails/utils/notificationService').notifyPaymentInFlight(...args),
    guestEmailMessage: (...args) => require('../domains/emails/utils/guestEmailHtml').guestEmailMessage(...args),
    emailDisplayNameOf: (...args) => require('../domains/emails/utils/emailTimeline').displayNameOf(...args),
    outsideStayVisitKind: () => require('../domains/emails/utils/outsideStayMailLog').VISIT_KIND,
    recordOutsideStayMail: (...args) => require('../domains/emails/utils/outsideStayMailLog').record(...args),
    findEmailLogByTemplateIdAndReservationId: (...args) => require('../domains/emails/models/paymentEmailReadsModel').findEmailLogByTemplateIdAndReservationId(...args),
    listEmailManualQueueByTemplateId: (...args) => require('../domains/emails/models/paymentEmailReadsModel').listEmailManualQueueByTemplateId(...args),
  });
  require('../domains/payments/ports/calendar').wire({
    getPayoutDueDaysIn: (database, platform) => require('../domains/calendar/models/platformsModel').readPayoutDueDaysIn(database, platform),
  });
  require('../domains/pricing/ports/devis').wire({
    findById: (id) => require('../domains/devis/models/devisModel').findById(id),
    recomputeQuote: (id) => require('../domains/devis/models/devisModel').recomputeQuote(id),
  });
  require('../domains/pricing/ports/reservations').wire({
    loadStayInput: (input) => require('../domains/reservations/models/pricingInputModel').load(input),
    applicableOptions: (...args) => require('../domains/reservations/ports/catalogueProvider').getApplicableOptions(...args),
    applicableResources: (...args) => require('../domains/reservations/ports/catalogueProvider').getApplicableResources(...args),
    quoteStoredReservation: (db, row) => require('../domains/reservations/utils/storedReservationQuote').quoteStoredReservation(db, row),
    soldeCaptureTrusted: (db, row) => require('../domains/reservations/utils/complementPaidSplit').soldeCaptureTrusted(db, row),
    notDepartureCharge: (...args) => require('../domains/reservations/utils/departureChargeLines').notDepartureCharge(...args),
    writeTouristTaxFreeze: (...args) => require('../domains/reservations/models/touristTaxFreezeWritesModel').writeTouristTaxFreeze(...args),
    stayRow: (...args) => require('../domains/reservations/models/pricingStayReadsModel').stayRow(...args),
    listStayLinesWithRowid: (...args) => require('../domains/reservations/models/pricingStayReadsModel').listStayLinesWithRowid(...args),
    sumPricedExtrasCents: (...args) => require('../domains/reservations/models/pricingStayReadsModel').sumPricedExtrasCents(...args),
    bucketAmountsOf: (...args) => require('../domains/reservations/models/pricingStayReadsModel').bucketAmountsOf(...args),
    taxOnArrivalOfStay: (...args) => require('../domains/reservations/models/pricingStayReadsModel').taxOnArrivalOfStay(...args),
    storedFreezeRow: (...args) => require('../domains/reservations/models/pricingStayReadsModel').storedFreezeRow(...args),
    stayTaxFacts: (...args) => require('../domains/reservations/models/pricingStayReadsModel').stayTaxFacts(...args),
  });
  require('../domains/clients/ports/stayClock').wire({
    dayReached: (...args) => require('../domains/pricing/utils/pricing/stayClock').dayReached(...args),
    dayPassed: (...args) => require('../domains/pricing/utils/pricing/stayClock').dayPassed(...args),
  });
  require('../domains/pricing/ports/finance').wire({
    refundLinesFreeingNights: (...args) => require('../domains/finance/models/pricingFinanceReadsModel').refundLinesFreeingNights(...args),
    refundLinesTotal: (...args) => require('../domains/finance/models/pricingFinanceReadsModel').refundLinesTotal(...args),
  });
  require('../domains/pricing/ports/payments').wire({
    computeInstallmentPaidSplit: (db, installmentId) => require('../domains/payments/utils/installmentPaidSplit').computeInstallmentPaidSplit(db, installmentId),
    installmentPaidRows: (...args) => require('../domains/payments/models/pricingPaymentReadsModel').installmentPaidRows(...args),
    installmentPlanOf: (...args) => require('../domains/payments/models/pricingPaymentReadsModel').installmentPlanOf(...args),
    settlementReceipts: (...args) => require('../domains/payments/models/pricingPaymentReadsModel').settlementReceipts(...args),
    hasInternalTender: (...args) => require('../domains/payments/models/pricingPaymentReadsModel').hasInternalTender(...args),
    soldeTendersOf: (...args) => require('../domains/payments/models/pricingPaymentReadsModel').soldeTendersOf(...args),
    settlementsOf: (...args) => require('../domains/payments/models/pricingPaymentReadsModel').settlementsOf(...args),
  });
  require('../domains/clients/ports/finance').wire({
    findRefunds: (...args) => require('../domains/finance/models/clientFinanceReadsModel').findRefunds(...args),
    findPlatformPenalties: (...args) => require('../domains/finance/models/clientFinanceReadsModel').findPlatformPenalties(...args),
  });
  require('../domains/clients/ports/clientStays').wire({
    listStayRowsWithPlatform: (db) => require('../domains/reservations/models/clientStayReadsModel').listStayRowsWithPlatform(db),
    listStayRows: (db) => require('../domains/reservations/models/clientStayReadsModel').listStayRows(db),
    listReservationRowsOfClient: (db, clientId) => require('../domains/reservations/models/clientStayReadsModel').listReservationRowsOfClient(db, clientId),
    listDevisRowsOfClient: (db, clientId) => require('../domains/reservations/models/clientStayReadsModel').listDevisRowsOfClient(db, clientId),
    listOpenDevisRows: (...args) => require('../domains/reservations/models/clientStayReadsModel').listOpenDevisRows(...args),
    listOrphanClients: (...args) => require('../domains/reservations/models/clientStayReadsModel').listOrphanClients(...args),
    isOrphanClient: (...args) => require('../domains/reservations/models/clientStayReadsModel').isOrphanClient(...args),
    countOrphanClients: (...args) => require('../domains/reservations/models/clientStayReadsModel').countOrphanClients(...args),
    countClientsKeptForTheirDevis: (...args) => require('../domains/reservations/models/clientStayReadsModel').countClientsKeptForTheirDevis(...args),
    listOrphanClientIds: (...args) => require('../domains/reservations/models/clientStayReadsModel').listOrphanClientIds(...args),
    listClientIdsWithoutStay: (...args) => require('../domains/reservations/models/clientStayReadsModel').listClientIdsWithoutStay(...args),
    listReservationsByKindAndConvertedReservationId: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').listReservationsByKindAndConvertedReservationId(...args),
    findReservationsById: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').findReservationsById(...args),
    listReservationsByColumn: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').listReservationsByColumn(...args),
    findReservationsPaidFlag: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').findReservationsPaidFlag(...args),
    findCancellationCompensations: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').findCancellationCompensations(...args),
    findReservationsSettledNotes: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').findReservationsSettledNotes(...args),
    findCancelledReservations: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').findCancelledReservations(...args),
    findSupersededReservations: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').findSupersededReservations(...args),
    listConvertedDevisAmong: (...args) => require('../domains/reservations/models/clientDeletionReadsModel').listConvertedDevisAmong(...args),
  });
  require('../domains/clients/ports/clientPurchasesPort').wire({
    stays: (...args) => require('../domains/reservations/models/reservationClientPurchasesModel').staysOf(...args),
    stayBaths: (...args) => require('../domains/reservations/models/reservationClientPurchasesModel').stayBathsOf(...args),
    countStays: (...args) => require('../domains/reservations/models/reservationClientPurchasesModel').countOf(...args),
    moveStays: (...args) => require('../domains/reservations/models/reservationClientPurchasesModel').moveClient(...args),
    sales: (...args) => require('../domains/payments/models/clientPurchaseSalesModel').salesOf(...args),
    countSales: (...args) => require('../domains/payments/models/clientPurchaseSalesModel').countOf(...args),
    moveSales: (...args) => require('../domains/payments/models/clientPurchaseSalesModel').moveClient(...args),
    tablesStillNaming: (...args) => require('./clientReferences').tablesStillNaming(...args),
    countEmails: (...args) => require('../domains/emails/models/clientGuestEmailSendsModel').countOf(...args),
    moveEmails: (...args) => require('../domains/emails/models/clientGuestEmailSendsModel').moveClient(...args),
  });
  require('../domains/settings/ports/catalogueFacts').wire({
    countProperties: (db) => require('../domains/catalogue/models/settingsFactsModel').countProperties(db),
    countActiveOptions: (db) => require('../domains/catalogue/models/settingsFactsModel').countActiveOptions(db),
    countResources: (db) => require('../domains/catalogue/models/settingsFactsModel').countResources(db),
    propertiesForTerms: (db, orderSql) => require('../domains/catalogue/models/settingsFactsModel').propertiesForTerms(db, orderSql),
  });
  require('../domains/settings/ports/foreignTables').wire({
    addReservationHistory: (db, reservationId, eventType, json) => require('../domains/reservations/models/financeWritesModel').addHistory(db, reservationId, eventType, json),
    dropPushDevicesOfUser: (db, userId) => require('../domains/emails/models/pushSubscriptionsCleanup').dropDevicesOfUser(db, userId),
    dropPushDevicesOfSupportAccounts: (db) => require('../domains/emails/models/pushSubscriptionsCleanup').dropDevicesOfSupportAccounts(db),
    countUpcomingPrivatizations: (db, today) => require('../domains/reservations/models/settingsStayReadsModel').countUpcomingPrivatizations(db, today),
    findTermsAcceptanceOfStay: (db, args) => require('../domains/reservations/models/settingsStayReadsModel').findTermsAcceptanceOfStay(db, args),
    countOpenPaymentLinks: (...args) => require('../domains/payments/models/settingsPaymentReadsModel').countOpenPaymentLinks(...args),
    countRemoteCancelPending: (...args) => require('../domains/payments/models/settingsPaymentReadsModel').countRemoteCancelPending(...args),
    countPendingLastLooks: (...args) => require('../domains/payments/models/settingsPaymentReadsModel').countPendingLastLooks(...args),
    countPlatforms: (...args) => require('../domains/calendar/models/settingsCalendarReadsModel').countPlatforms(...args),
    countClosuresFrom: (...args) => require('../domains/calendar/models/settingsCalendarReadsModel').countClosuresFrom(...args),
  });
}

wirePorts();
module.exports.wirePorts = wirePorts;
