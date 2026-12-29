/**
 * What a plugin file may `require` from the core (specs/plugins/plugins-phase-1-sdk.md rules 3 and 11).
 *
 *   core    — the services of the running app (the same object as `ctx.core`).
 *   models  — core models bound to a GIVEN database, for plugin models that run on `ctx.db` in
 *             production and on an in-memory database in tests.
 *   pricing, calendar — pure core helpers a plugin computes with.
 *
 * Everything is resolved lazily: plugins load while the core is still booting.
 */

// specs/plugins/plugins-phase-2-hosts.md rule 2 — the core modules the plugins moved in phase 2 still call:
// the money they read or write stays in the core (the SAS commit, the journal's inputs, pricing), the
// plugin only calls it. One reviewed list, one line per module, each with the plugin that needs it.
// `coreModule(name)` refuses anything else, so a plugin cannot reach the core by a side door.
const manifestVersions = new Map();

const CORE_MODULES = Object.freeze({
  database: '../../database', // every plugin model binds to the app's database in production
  settingsModel: '../../domains/settings/models/settingsModel', // core settings a plugin reads (company, VAT, fiscal year)
  // sas
  reservationsModel: '../../domains/reservations/models/reservationsModel', // the SAS reads the stay and calls the core commit (its money)
  linenItemsModel: '../../domains/catalogue/models/linenItemsModel', // « Facturables » linen prices, read and edited by the SAS
  repairAmountsModel: '../../domains/reservations/models/repairAmountsModel', // « Facturables » repair prices; the departure commit prices from them
  breakfastModel: '../../domains/catalogue/models/breakfastModel', // the breakfast page state of the arrival SAS
  optionsModel: '../../domains/catalogue/models/optionsModel', // the catalogue the arrival SAS may still sell
  sasCommitHooks: '../../domains/reservations/utils/sasCommitHooks', // the steps of other plugins, around the core commit (phase 3c rule 6)
  sasOptionSale: '../../domains/reservations/utils/sasOptionSale', // what the check-in may sell, priced by the core — kept under this name over `extraSale` (SDK 2.30.0, pricing-components D24)
  arrivalSasPlan: '../../domains/reservations/utils/arrivalSasPlan', // the arithmetic of the arrival plan, shared by preview and commit
  departureSasPlan: '../../domains/reservations/utils/departureSasPlan', // the arithmetic of the departure plan, shared by preview and commit
  arrivalPaymentGroup: '../../domains/pricing/utils/arrivalPaymentGroup', // the single arrival payment the commit recorded
  optionCategoriesMigration: '../../domains/catalogue/models/optionCategoriesMigration', // CATERING_CATEGORY, the « Restauration » catalogue
  roles: '../../domains/settings/constants/roles', // isReceptionOnly — the reception role stays core (rule 13)
  sasEditWindow: '../../domains/reservations/utils/sasEditWindow', // the reception's day window, shared with the fiche and the status toggle
  reservationSettlement: '../../domains/pricing/utils/reservationSettlement', // what the stay still owes at the door
  platformNameFormat: '../../domains/catalogue/utils/platformNameFormat', // direct channel vs platform for the stay step
  receptionView: '../../domains/reservations/utils/receptionView', // the reception's money-stripped reads and commits
  planningDateRange: '../../shared/planningDateRange', // linen, hourly-resources — the span cap of the planning reads (DATA-1)
  // website-booking — the public API prices, checks and records with the core's own models (rule 23)
  propertiesModel: '../../domains/catalogue/models/propertiesModel', // the catalogue the site lists
  resourcesModel: '../../domains/catalogue/models/resourcesModel', // resources offered and checked on a quote
  strictestMinNights: '../../domains/reservations/utils/strictestMinNights', // the strictest minimum stay of a set of properties on an arrival date (SDK 2.47.0, multi-property-stays rule 25)
  cleaningOption: '../../domains/pricing/utils/cleaningOption', // « is this option the end-of-stay cleaning? » (SDK 2.47.0)
  propertyOptionDefaultsModel: '../../domains/catalogue/models/propertyOptionDefaultsModel', // defaults merged into a quote
  propertyDefaultOptions: '../../domains/catalogue/utils/propertyDefaultOptions', // the merge of those defaults
  clientsModel: '../../domains/clients/models/clientsModel', // find or create the guest of a booking request
  devisModel: '../../domains/devis/models/devisModel', // a booking request creates a draft devis
  termsModel: '../../domains/settings/models/termsModel', // current CGV version per activity, the acceptance record (rule 26; per activity since the campaigns spec rule 37)
  termsActivities: '../../domains/settings/utils/termsActivities', // the activities whose terms exist: list / find / resolve (declared with `ctx.termsActivity`, SDK 2.33.0)
  termsAcceptance: '../../domains/settings/utils/termsAcceptance', // `requireAccepted`: the refusal code owed for an activity's current terms (SDK 2.33.0)
  updateStateModel: '../../domains/settings/models/updateStateModel', // the WordPress plugin release the manifest serves
  pricing: '../../domains/pricing/utils/pricing', // the quote engine
  directQuote: '../../domains/pricing/utils/directQuote', // the website's quote (default options merged), also priced by google-vacation-rentals (SDK 2.4.0)
  reservationHelpers: '../../domains/pricing/utils/reservationHelpers', // today's date, as the engine reads it
  bookingHorizon: '../../domains/calendar/utils/bookingHorizon', // how far ahead the public may book: the lodging's setting, the refusal sentence (SDK 2.33.0)
  capacity: '../../domains/reservations/utils/capacity', // guest capacity of a property
  devisHelpers: '../../domains/pricing/utils/devisHelpers', // the extra-guest row of a quote, read from its pricing
  blockedDates: '../../domains/reservations/utils/blockedDates', // availability, shared with the public payment
  changeover: '../../domains/pricing/utils/changeover', // arrival/departure weekdays, for the site's next bookable night (SDK 1.3.0)
  mealPortions: '../../domains/catalogue/utils/mealPortions', // per-person card options and their caps
  moneyInHand: '../../domains/payments/utils/moneyInHand', // meetch — what a stay's receipts really hold: reconciled, or never due at the bank (SDK next)
  refundRegister: '../../domains/finance/controllers/refundsController', // meetch — `buildRegister(reservationId)`: what each line of a stay can still give back (SDK next)
  quotePostProcessors: '../../domains/catalogue/utils/quotePostProcessors', // the insurance price a plugin sets on a quote (phase 3b rule 2)
  insuranceOffer: '../../domains/reservations/utils/insuranceOffer', // no insurance on the site while no plugin offers it (phase 3b rule 6)
  resourceOffer: '../../domains/catalogue/utils/resourceOffer', // nothing sold by the hour on the site while no plugin offers it (phase 3c rule 18)
  translationResolver: '../../domains/emails/utils/translationResolver', // the English catalogue
  optionVisibility: '../../domains/catalogue/utils/optionVisibility', // internal options never reach the site
  optionGrouping: '../../domains/catalogue/utils/optionGrouping', // options grouped by category
  publicLabels: '../../domains/catalogue/utils/publicLabels', // public wording, shared with the core meal portions
  publicDevisToken: '../../shared/publicDevisToken', // the capability token of a website devis
  publicPaymentMode: '../../domains/payments/utils/publicPaymentMode', // full or deposit, shared with the public payment
  paymentProviders: '../../domains/payments/utils/paymentProviders', // whether the site can take a payment now (public-online-payment rule 12)
  attributionChannel: '../../shared/attributionChannel', // request origin, read by finance (rule 26)
  babyBedResource: '../../domains/catalogue/utils/babyBedResource', // the baby-bed flag of a public resource
  releaseClient: '../../domains/settings/utils/releaseClient', // the allowed download hosts of the plugin manifest
  notificationService: '../../domains/emails/utils/notificationService', // « Nouvelle demande de devis » (rule 26)
  publicHttp: '../../domains/catalogue/utils/publicHttp', // the public envelope, shared with the public payment
  publicPaymentController: '../../domains/payments/controllers/public/publicPaymentController', // pay/status, the core's provider-neutral money path
  rateLimiters: '../../domains/catalogue/utils/rateLimiters', // the booking-request and payment-status limiters
  enforceSubscription: '../../middleware/enforceSubscription', // closedWhenReadOnly on the only public write
  // accounting-export
  platformsModel: '../../domains/calendar/models/platformsModel', // the journal's commission config; the account plan writes its two columns (rule 20)
  refundsModel: '../../domains/finance/models/refundsModel', // refunds by month, mirrored as avoirs in the journal
  basketRefundOutcome: '../../domains/pricing/utils/pricing/refunds/basketOutcome', // guest-app — what a basket tells the poller: not honoured, partly owed (pricing-components rule 75, SDK 2.31.0)
  refundGivenBack: '../../domains/finance/utils/refundGivenBack', // guest-app — whether an order's lines were given back by the refund register: the staff list's « Remboursée » (guest-app rule 110 b reading of 2026-11-16, SDK 2.32.0)
  cancellationCompensationsModel: '../../domains/reservations/models/cancellationCompensationsModel', // compensations received by month, booked in the journal
  midStayExtras: '../../domains/pricing/utils/midStayExtras', // the mid-stay share of a complement, kept out of its entry
  storedMoneySplit: '../../domains/reservations/utils/storedMoneySplit', // accounting-export — the stored-money split, shared with the cancellation (payment-schedule rule 55)
  complementAllocation: '../../domains/reservations/utils/complementAllocation', // the stored ventilation of an adjusted complement
  csv: '../../shared/csv', // the generic CSV writer the sales export serialises with
  settingsValidation: '../../domains/settings/utils/settingsValidation', // the VAT-rate validator of the account plan
  vat: '../../domains/pricing/utils/pricing/vat', // the VAT component: the one place a TTC amount is split (pricing-components rule 61, SDK 2.30.0 — plugins-phase-1-sdk rule 54)
  vatRegimeModel: '../../domains/finance/models/vatRegimeModel', // the VAT rate and regime of each sale: the journal reads them per reservation (vat-optional-mode rule 8, SDK 2.8.0)
  // sas, hourly-resources, website-booking — one sale service, its read model and the head's price read (pricing-components rules 10, 27, 31, SDK 2.30.0)
  extraSale: '../../domains/reservations/utils/extraSale', // quote / sell / changeLine, the sale detail and the departure section of the SAS
  saleDetail: '../../domains/reservations/utils/saleDetail', // the one read model of what a stay sold (rule 31); `buildDocumentDetail` is its form for a standalone document (SDK 2.32.0)
  standaloneSaleLinks: '../../domains/payments/utils/standaloneSaleLinks', // the payment link of a standalone sale's reste: linkOf / mint / withdraw / emailLink (outside-booking-sas rules 39-42, SDK 2.32.0)
  suggestedArticles: '../../domains/emails/utils/suggestedArticles', // the articles suggested for a sale context: resolve / kinds / save (outside-booking-sas rules 35-38, SDK 2.32.0; plugins declare contexts with `ctx.suggestionContexts`)
  salePaymentReconciliation: '../../domains/payments/utils/salePaymentReconciliation', // `badgesOf(payments)`: « À rapprocher » / « Rapproché » of an outside sale's payments (outside-booking-fiche-page rule 30, SDK 2.52.0)
  siteOptionLines: '../../domains/catalogue/utils/siteOptionLines', // `engineOptionLine`, `optionCounts`: the count a visitor adjusts on the bath linen and the bathrobe (bathrobe-stay-option rules 6-7, SDK 2.56.0)
  equipmentHandouts: '../../domains/reservations/utils/equipmentHandouts', // `list({ from, to })`: the per-person equipment the live plugins' sessions hand out (bathrobe-stay-option rule 18, SDK 2.56.0)
  pendingStayItems: '../../domains/reservations/utils/pendingStayItems', // `pendingOf`: the caution and the arrival complement the guest still owes after the arrival SAS (arrival-sas-rework rules 4, 7-8, SDK 2.59.0)
  stayNoteSettlement: '../../domains/reservations/utils/stayNoteSettlement', // `payableOf` / `settle`: what « Régler ma note » asks and what its paid card link settles (arrival-sas-rework rules 30-35, SDK 2.59.0)
  sessionMailFacts: '../../domains/emails/utils/sessionMailFacts', // `sessionMailFacts`: the facts of a bath session's confirmation — day, hours, party, what is provided and what to bring — one place for the site's and « Mon bain »'s mail (session-confirmation-warm-and-calendar rules 3, 5, SDK 2.60.0)
  breakfastComposition: '../../domains/catalogue/utils/breakfastComposition', // `readComposition` / `compositionError` / `defaultsFor`: the breakfast composition one per person, whoever enters it (arrival-sas-rework rules 26-28, SDK 2.59.0)
  arrivalTimeChange: '../../domains/reservations/utils/arrivalTimeChange', // `times` / `quote` / `apply`: the guest's change of arrival hour on a stored stay, its early-arrival surcharge included (guest-app-arrival-time rules 5-18, SDK 2.55.0)
  complementBuckets: '../../domains/reservations/utils/complementBuckets', // `splitComplementBuckets`: the stay's complements by moment, reused for a session's buckets (outside-booking-fiche-page rules 36, 41, SDK 2.53.0)
  guestAppLinkMail: '../../domains/emails/utils/guestAppLinkMail', // `sendStayAppLink({ database, reservationId, appUrl })`: the « Lien de l’application » e-mail of a stay, logged in `email_log` (guest-app-link-email rules 1-2, 7, SDK 2.74.0)
  paymentCoverage: '../../domains/pricing/utils/paymentCoverage', // `coverageOf({ lines, allocations, extra })`: what each payment paid, line by line, for a fiche's summary (fiche-payment-coverage rules 4-6, 9, SDK 2.69.0)
  standaloneSale: '../../domains/payments/utils/standaloneSale', // the sale of an article with no stay: quote / sell / offerLine / removeLine / pay / cancel (pricing-components rules 53, 74, SDK 2.32.0)
  articles: '../../domains/pricing/utils/pricing/articles', // the Articles head: `read` prices one candidate line, `unitsPerQuantity` its units
  catalogue: '../../domains/reservations/ports/catalogueProvider', // the lodging's own price of an option or a resource (hourly-resources: the booking's price row)
  stayClock: '../../domains/reservations/models/stayClockModel', // `phaseForReservation`: has the stay started (rules 44-46)
  // every plugin that rounds an amount or reads cents — the named exact variants of the shared helpers (pricing-components rule 38, SDK 2.31.0)
  money: '../../shared/money', // `roundMoney` and its exact variants, `toCents`…, the French parsers
  platformPayment: '../../domains/pricing/utils/pricing/platformPayment', // online-payment — what a platform pays out: `acompteNet`, `grossOf`, `payoutWithPenalty` (rule 70)
  // online-payment — the provider hands the core what it reads; the core records it (phase 3a rule 4)
  paymentLinksModel: '../../domains/payments/models/paymentLinksModel', // the webhook finds its link by provider id
  paymentPollRunner: '../../domains/payments/utils/paymentPollRunner', // the paid effect and the poll pass, core money
  paymentEffectDeps: '../../domains/payments/utils/paymentEffectDeps', // confirmation email, conflict check, notifications
  qonto: '../../domains/payments/utils/qonto', // the Qonto library, shared with the control plane (phase 3a rule 22)
  // online-payment, bank reconciliation — what the fiche expects, and the fiche's own payment mark (rule 34)
  reservationLedger: '../../domains/reservations/utils/reservationLedger', // the payments ledger the expected receipts are read from (rule 10)
  reservationPaymentMark: '../../domains/reservations/utils/reservationPaymentMark', // « Marquer perçu » without a request, same guards
  platformDisplay: '../../domains/catalogue/utils/platformDisplay', // the platform's display name on a reconciliation line
  // accounting-export — the tourist tax shared over the installments of a plan (direct-installments rule 39)
  installmentPlan: '../../domains/pricing/utils/installmentPlan', // pure plan rules, shared with the books
  // online-payment, bank reconciliation — each installment of a plan is a receipt of its own (direct-installments rule 38)
  installmentsModel: '../../domains/payments/models/installmentsModel', // the plan's rows, read through the core model
  // accounting-export — a platform penalty is an entry of its own, dated on the penalty (reconciliation-assisted-matching rule 28)
  platformPenaltiesModel: '../../domains/finance/models/platformPenaltiesModel', // the penalty lines of a stay
  // neat — the stay it subscribes is priced by the core engine; failures reach the admins by push (phase 3b rule 7)
  reservationEngineInput: '../../domains/reservations/utils/reservationEngineInput', // the engine input of a stored stay
  pushService: '../../domains/emails/utils/pushService', // « Souscriptions Neat » push
  // hourly-resources — the resources, the stays and their sessions stay core tables (phase 3c rule 16)
  invoiceMail: '../../domains/emails/utils/invoiceMail', // `isValidEmail` / `attachmentName` / `factsOf` / `preview`: the manual `outside_invoice` e-mail of an invoice (online-sale-invoices rules 26-28, SDK 2.60.0)
  emailAddress: '../../shared/emailAddress', // `isValidEmailAddress`: the one e-mail check a client record is written with, so a front door refuses what `clients.findOrCreate` would throw on (outside-booking-client-record rule 11, SDK 2.72.0)
  billingAddress: '../../shared/billingAddress', // `readBilling(raw, { name })` / `COUNTRIES`: the billing details a site form asks, judged once for every seller plugin (session-booking-billing-address rule 3)
  promoCodes: '../../domains/pricing/utils/promoCodes', // `judge` / `hold` / `confirm` / `release` / `targets`: what a seller plugin asks to discount a sale with a promo code, whichever plugin judges the codes (promo-codes rule 19, SDK 2.78.0)
  quoteTransferMatching: '../../domains/devis/utils/quoteTransferMatching', // `decide` / `confirm` / `recordPaid` / `announce`: what a bank credit says about an open devis and the one entry point that turns a devis paid by transfer into a reservation (quote-full-or-installments rules 16-20, SDK 2.80.0)
  localDate: '../../shared/localDate', // `localIsoDate` / `localHourMinute`: the day and the time of day on the server's clock, the operator's own (resource-ignition-and-session-push rule 10, SDK 2.76.0)
  scheduledPushPass: '../../domains/emails/utils/scheduledPushPass', // `runScheduledPushPass({ pushService, events, firstRun })`: the send-once, stamp, no-flood-after-restart pass the lodging, breakfast and resource pushes share (resource-ignition-and-session-push rules 10-13, SDK 2.76.0)
  emailMoney: '../../shared/emailMoney', // an amount as a guest e-mail writes it, in the mail's language: `emailAmount(amount, lang)` (outside-stay-email-log rule 19, SDK 2.51.0)
  dateFr: '../../shared/dateFr', // the planning cards' and the occupancy strip's French times
  // linen, school-holidays, hourly-resources — the date window of every entered date (reservations-backend-mvc rule 13)
  stayDates: '../../shared/stayDates',
  // gate-access, guest-app, hourly-resources — one stay window for the gate keys, the guest sessions and the guest's
  // hourly slots, all on the Paris wall clock (specs/guest-app/guest-app.md rules 2, 28, SDK 2.26.0)
  stayWindow: '../../domains/reservations/utils/stayWindow',
  // guest-app, hourly-resources — when a bath session may no longer be moved: its ignition time passed or its « Démarrer » ticked (resource-ignition-task rule 9, SDK 2.42.0)
  sessionMoveLock: '../../domains/reservations/utils/sessionMoveLock',
  sessionEquipment: '../../domains/reservations/utils/sessionEquipment', // the equipment per person of the stay's sessions: the units the arrival SAS sells, the managed line's baseline (SDK 2.44.0)
  // guest-app — the wifi password of a lodging, encrypted at rest like the other stored secrets (specs/guest-app/guest-app.md §5)
  encryption: '../../domains/settings/utils/encryption',
  // website-booking, guest-app — one projection of an option and a resource for every surface that sells them (specs/guest-app/guest-app.md rule 24)
  publicCatalogProjection: '../../domains/catalogue/utils/publicCatalogProjection',
  // guest-app — the shop is open exactly when the fiche takes mid-stay extras (specs/guest-app/guest-app.md rule 27)
  midStayExtrasWindow: '../../domains/reservations/utils/midStayExtrasWindow',
  // guest-app — Soliomap's feed, read like an iCal feed: public addresses only, bounded body (specs/guest-app/guest-app.md rule 15bis)
  safeFeedFetch: '../../shared/safeFeedFetch',
  // guest-app — the booklet photos live under the instance's uploads, served by `/uploads` (specs/guest-app/guest-app.md §5)
  instancePaths: '../../db/instancePaths',
  // guest-app — a plugin's order written on the fiche as mid-stay extras, priced by its engine (specs/plugins/plugins-phase-1-sdk.md rule 47)
  midStayOrderCommit: './midStayOrderCommit', // kept thin over `extraSale` (SDK 2.26.0 names, pricing-components D24)
  // guest-app — its own session cookie is Secure exactly when the core's is (`HTTPS_ENABLED`, specs/guest-app/guest-app.md rule 4)
  securityConfig: '../../domains/settings/utils/securityConfig',
  // guest-app — the studio re-reads its admin like every `/api` route does (specs/guest-app/guest-app.md rule 47)
  requireAuth: '../../domains/settings/utils/requireAuth',
  // accounting-export — the accounting synthesis reads the core's own finance figures, never a second
  // derivation (specs/accounting/accounting-synthesis.md rules 7-10, SDK 2.23.0)
  financeModel: '../../domains/finance/models/financeModel', // the stays' revenue of a window and the tourist-tax extraction
  financeDashboardModel: '../../domains/finance/models/financeDashboardModel', // the one « comparable with last year » reading
  // accounting-export, online-payment — the cheques with a planned bank date, cashed or not (specs/payments/cheque-planned-bank-date.md, SDK next)
  pendingChequesModel: '../../domains/finance/models/pendingChequesModel',
  financeWindow: '../../domains/pricing/utils/financeWindow', // the custom window's refusals, shared with the Suivi financier
  fiscalYear: '../../domains/finance/utils/fiscalYear', // the exercise bounds of the app's closing month
  yearOverYear: '../../domains/finance/utils/yearOverYear', // one year earlier, and the change in percent
  // accounting-export, online-payment, sas — one payment split over several methods (specs/payments/mixed-method-payments.md,
  // SDK 2.24.0): its rules, its settlements, and the one writer the SAS records them through
  paymentTenders: '../../domains/pricing/utils/paymentTenders',
  paymentSettlementsModel: '../../domains/payments/models/paymentSettlementsModel',
  paymentSettlementService: '../../domains/payments/utils/paymentSettlementService',
  accountingDownloadsModel: '../../domains/payments/models/accountingDownloadsModel', // what the accountant's downloads hold (cheque-planned-bank-date rule 23)
  // a plugin drawing a document in the look of the devis uses the same embedded faces (SDK 2.33.0)
  pdfFonts: '../../domains/devis/utils/pdfFonts',
  // a plugin's prepaid instrument: what a quote holds of it, and the money a stay received from it (SDK 2.33.0)
  prepaidSources: '../../domains/finance/utils/prepaidSources',
  prepaidReceipts: '../../domains/finance/utils/prepaidReceipts',
  // hourly-resources, online-payment, accounting-export — the invoice issuer and the sales made outside any stay
  // (specs/resources/resource-booking-pricing-and-invoicing.md rules 1, 14, 20-21, SDK 2.25.0)
  invoiceIssuers: '../../domains/finance/utils/invoiceIssuers',
  standaloneSales: '../../domains/payments/utils/standaloneSales',
  // accounting-export — the entries a plugin books in its own journal (specs/payments/mollie-rolling-reserve-and-incoming-payments.md
  // rules 28-31, SDK 2.29.0)
  journalEntries: '../../domains/payments/utils/pluginJournalEntries',
  // accounting-export — the journal is the core's AccountingOutput; the plugin keeps its routes, account plan and settings
  // (specs/pricing/pricing-components.md rule 63, SDK 2.30.0 — plugins-phase-1-sdk rule 54)
  accountingOutput: '../../domains/finance/utils/accounting/accountingOutput', // the journal entries of a period, built from the read models (pricing-components rule 63, SDK 2.30.0)
  legacyBucketSplit: '../../domains/pricing/utils/legacyBucketSplit', // the legacy derivation of the buckets an entry books from stored money (rule 63)
  refundJournal: '../../domains/pricing/utils/pricing/refunds/journal', // the avoir, requalification and closing entries of a refund (rules 63-64)
  csvJournal: '../../domains/finance/utils/accounting/exporters/csvJournal', // the CSV journal exporter (rule 63)
  salesJson: '../../domains/finance/utils/accounting/exporters/salesJson', // the sales JSON exporter (rule 63)
  synthesisExporter: '../../domains/finance/utils/accounting/exporters/synthesis', // the synthesis exporter: VAT return, checks, collections (rule 63)
  // the price table of an add-on sold outside a stay, one function for every plugin that offers one (site-outside-resource-booking rule 37, SDK 2.36.0)
  addOnPricing: '../../domains/payments/utils/addOnPricing',
  // the quote e-mail of a website request: the link, the PDF, the send or the queue (site-quote-email rules 8-14f, SDK 2.39.0)
  siteQuoteMail: '../../domains/emails/utils/siteQuoteMail',
});

function coreModule(name) {
  const target = CORE_MODULES[name];
  if (!target) throw new Error(`[sdk] core module "${name}" is not exposed to plugins`);
  const model = require(target); // eslint-disable-line import/no-dynamic-require, global-require
  return name === 'reservationsModel' ? require('../../domains/reservations/models/reservationsSdkSurface').surfaceOf(model) : model;
}

module.exports = Object.freeze({
  core: require('./coreServices'),
  coreModule,
  CORE_MODULE_NAMES: Object.freeze(Object.keys(CORE_MODULES)),
  models: Object.freeze({
    properties: (db) => require('../../domains/catalogue/models/propertiesModel').buildModel(db),
    closures: (db) => require('../../domains/calendar/models/establishmentClosuresModel').create(db),
    absences: (db) => require('../../domains/calendar/models/operatorAbsencesModel').create(db),
    tariffJournal: (db) => require('../../domains/pricing/models/tariffChangeJournalModel').createTariffChangeJournalModel(db),
  }),
  roles: Object.freeze({ ADMIN: require('../../domains/settings/constants/roles').ADMIN }),
  // SDK 2.33.0 — what every /public/v1 tree carries: the key guard, the visitor the proxy relays, the per-visitor limiter.
  // `publicApi` is the three in order, for `router.use(...sdk.middleware.publicApi)`.
  middleware: Object.freeze({
    get requirePublicApiKey() { return require('../../domains/catalogue/utils/requirePublicApiKey'); },
    get visitorContext() { return require('../../domains/settings/utils/connectorVisitorContext'); },
    get publicApiLimiter() { return require('../../domains/catalogue/utils/rateLimiters').publicApiLimiter; },
    // SDK 2.75.0 — the generic signed-connector guard (key + HMAC + freshness) and its `canonicalString`: `buildRequireSignedConnector({ keyEnv, secretEnv, timestampHeader, signatureHeader })`.
    get signedConnector() { return require('../../domains/settings/utils/requireSignedConnector'); },
    get publicApi() {
      return Object.freeze([this.requirePublicApiKey, this.visitorContext, this.publicApiLimiter]);
    },
  }),
  // SDK 2.33.0 — the signed proof-of-work of the public site (utils/proofOfWork.js): issue, verify, solve, the address key.
  get proofOfWork() { return require('../../domains/settings/utils/proofOfWork'); },
  // SDK 2.35.0 — the one judgment of that proof for every public form (signed for the address, solved, spent once across all forms, difficulty up to date): `createProofGuard({ secret }).check({ body, ip })`.
  get proofGuard() { return require('../../domains/settings/utils/proofOfWorkGuard'); },
  // Secrets the operator copies into another system live in server/.env.local, never in the database.
  secrets: Object.freeze({
    getOrCreate: (name, byteLength = 32, options) => require('../../domains/settings/utils/localEnv').getOrCreateSecret(name, byteLength, options),
    // A new value for a secret another system holds a copy of (specs/plugins/plugins-phase-2-hosts.md rule 31).
    // Read it with getOrCreate(name, n, { rotatable: true }) so the file wins over a stale inherited copy.
    rotate: (name, byteLength = 32) => require('../../domains/settings/utils/localEnv').rotateSecret(name, byteLength),
  }),
  pricing: Object.freeze({
    normalizeProgressiveTiers: (...args) => require('../../domains/pricing/utils/pricing').normalizeProgressiveTiers(...args),
  }),
  calendar: Object.freeze({
    frenchPublicHolidays: (...args) => require('../../domains/calendar/utils/frenchHolidays').getFrenchPublicHolidays(...args),
  }),
  // The version of the running plugin (audit r3, N-0): its manifest sits next to `server/` in a package and
  // next to `index.js` in the source tree; `dir` is the plugin's `__dirname`.
  manifestVersion: (dir) => {
    if (!manifestVersions.has(dir)) {
      const fs = require('fs');
      const path = require('path');
      const at = [path.join(dir, 'manifest.json'), path.join(dir, '..', 'manifest.json')].find((f) => fs.existsSync(f));
      if (!at) throw new Error(`manifestVersion: no manifest.json in ${dir} or its parent`);
      manifestVersions.set(dir, JSON.parse(fs.readFileSync(at, 'utf8')).version);
    }
    return manifestVersions.get(dir);
  },
  // Read-only IMAP for the plugins that read booking mails (specs/platforms/airbnb-mail-intake.md rule 4).
  mailbox: Object.freeze({
    readMailsFrom: (...args) => require('./mailboxReader').readMailsFrom(...args),
    testConnection: (...args) => require('./mailboxReader').testConnection(...args),
    imapHostFor: (...args) => require('./mailboxReader').imapHostFor(...args),
    resolveImapHost: (...args) => require('./mailboxReader').resolveImapHost(...args),
  }),
  // The shared base of the mail-reading intake plugins: `intakesTable`, `readPass`, `mount`, `summarizeMails`
  // (specs/plugins/sdk-mail-intake-base.md).
  get mailIntake() { return require('./mailIntake'); },
  // The carrier of the userscript intakes: secret, public door, support-session guard (specs/platforms/airbnb-contact-userscript.md §4.1).
  get pageIntake() { return require('./pageIntake'); },
  // A setting mapping logement ids to something names a logement of the core, or one already stored (a deleted
  // logement's line never blocks a save): a phantom key would bypass a « nothing tied yet » skip and tie a logement
  // created later to a value nobody chose. `validate: (v) => … || sdk.unknownLogementKey(ctx, 'key')(v)`.
  unknownLogementKey: (ctx, settingKey) => (raw) => {
    let map;
    try { map = JSON.parse(raw || '{}'); } catch { return null; }
    let stored = {};
    try { stored = JSON.parse(ctx.settings.get(settingKey) || '{}') || {}; } catch { /* unreadable: nothing exempt */ }
    const allowed = new Set([...ctx.db.prepare('SELECT id FROM read_properties').all().map((r) => String(r.id)), ...Object.keys(stored)]);
    // The key as written, never its number: « 01 » is not logement 1 to every reader.
    return Object.keys(map || {}).some((k) => !allowed.has(k)) ? 'Logement inconnu.' : null;
  },
});
