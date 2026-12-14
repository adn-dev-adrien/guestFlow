/**
 * The hand-written half of the architecture documentation (specs/tech/architecture-docs-site.md rule 1).
 *
 * What code cannot tell lives here: who uses GuestFlow, which outside systems it talks to, which programs it is
 * made of, how the files group into business components, and the key flows. Everything else — modules, exports,
 * dependency edges, tables touched, the ER diagram, line counts — is extracted from the code by
 * `scripts/architecture/`.
 *
 * Adding, moving or removing a file, component or container? Edit this file, then run `npm run docs:check`:
 *   - every analysed file belongs to exactly ONE component, by the path globs below (rule 2);
 *   - the sequences at the bottom are checked against the code (rule 5).
 * Globs: `*` stays inside a folder, `**` crosses folders, `{a,b}` alternates.
 */

/* ------------------------------------------------------------------ L1: people and outside systems */

export const system = {
  id: 'guestflow',
  name: 'GuestFlow',
  tech: 'Software system',
  description: 'Manages tourist accommodations: bookings, clients, properties, finances, quotes, calendar and iCal sync, guest stay app.',
};

export const people = [
  { id: 'operator', name: 'Operator', description: 'Runs the accommodation: bookings, quotes, finances, the guest app content.' },
  { id: 'guest', name: 'Guest', description: 'Books on the website, pays, then uses the stay app on a phone.' },
  { id: 'accountant', name: 'Accountant', description: 'Receives the accounting exports and reads the books.' },
  { id: 'platform-operator', name: 'Platform operator', description: 'Runs the hosted fleet: customers, plans, releases (control plane console).' },
];

export const externals = [
  { id: 'ota', name: 'Booking platforms', tech: 'Booking.com, Airbnb, Gîtes de France…', description: 'Bookings arrive by iCal feeds and by notification e-mails read from a mailbox; GuestFlow publishes an iCal export so no night is sold twice.' },
  { id: 'google', name: 'Google', tech: 'Calendar API, Vacation Rentals', description: 'Calendar sync of stays and the Google Vacation Rentals feed.' },
  { id: 'qonto', name: 'Qonto', tech: 'Bank API', description: 'Payment links, webhooks, bank transactions for reconciliation, invoices.' },
  { id: 'mollie', name: 'Mollie', tech: 'Payment API', description: 'Online payments and settlement statements.' },
  { id: 'smtp', name: 'E-mail server', tech: 'SMTP / IMAP', description: 'Sends guest and operator e-mails; the mailbox is read for platform notifications.' },
  { id: 'meteo', name: 'Météo-France', tech: 'Vigilance API', description: 'Weather alerts shown to the operator.' },
  { id: 'sowel', name: 'Sowel', tech: 'Home-automation hub', description: 'Hot tub, heating and gate access at the property (guest portal).' },
  { id: 'github', name: 'GitHub Releases', tech: 'HTTPS', description: 'Signed release archives and release notes; GuestFlow polls hourly and installs on the operator\'s click.' },
  { id: 'wordpress', name: 'WordPress site', tech: 'Website', description: 'The public website: booking funnel, calendar, gift vouchers; it embeds the GuestFlow WordPress plugin.' },
];

/** Relations of L1, `[from, to, label]`. `system` is GuestFlow itself. */
const contextRelations = [
  ['operator', 'system', 'Manages stays (web, mobile)'],
  ['guest', 'system', 'Uses the stay app'],
  ['guest', 'wordpress', 'Books online'],
  ['system', 'accountant', 'Accounting exports'],
  ['ota', 'system', 'iCal feeds, notification e-mails'],
  ['system', 'ota', 'iCal export'],
  ['system', 'google', 'Syncs calendar, feed'],
  ['wordpress', 'system', 'Public API /public/v1'],
  ['system', 'qonto', 'Payment links, bank'],
  ['system', 'mollie', 'Payments, statements'],
  ['system', 'smtp', 'Sends and reads mail'],
  ['system', 'meteo', 'Reads alerts'],
  ['system', 'sowel', 'Drives devices'],
  ['system', 'github', 'Checks, downloads releases'],
  ['platform-operator', 'system', 'Operates the fleet'],
];

/* ------------------------------------------------------------------ L2: containers */

export const containers = [
  { id: 'management', name: 'Management app', tech: 'React 19 · MUI 9', description: 'The operator\'s web app: pages, forms, planning. Renders and interacts; all business rules live on the server.' },
  { id: 'api', name: 'API server', tech: 'Node.js · Express', description: 'Fat backend: every business rule (prices, balances, dates), routes, controllers, models, auth, encryption; the scheduled passes (iCal sync, e-mail sequences, payment polling, purges, update check) run in this same process.' },
  { id: 'database', name: 'SQLite database', tech: 'better-sqlite3', description: 'The single database, schema.sql replayed at boot plus guarded migrations; secrets encrypted AES-256-GCM.', kind: 'db' },
  { id: 'plugins', name: 'Server plugins', tech: 'Plugin host + SDK', description: 'Optional modules loaded by the plugin host: platform intakes, online payment, linen, hourly resources, guest app server side…' },
  { id: 'guest-app', name: 'Guest app', tech: 'React PWA', description: 'The guest\'s phone app during the stay: booklet, hot tub, heating, shop, gate.' },
  { id: 'studio', name: 'Studio app', tech: 'React', description: 'The operator\'s editor of the guest app content, with a phone preview.' },
  { id: 'control-plane-server', name: 'Control plane server', tech: 'Node.js · Express', description: 'One GuestFlow process per customer behind a thin console: provisioning, plans, signed licences (Ed25519), releases, billing.' },
  { id: 'control-plane-client', name: 'Control plane console', tech: 'React', description: 'The platform operator\'s console: fleet, customers, catalogue, versions, registry.' },
  { id: 'wordpress-plugin', name: 'WordPress plugin', tech: 'PHP · JS blocks', description: 'The guestflow-booking plugin: booking blocks, REST proxy to the public API, updater.' },
];

/** Relations of L2, `[from, to, label]`; an external id stands for the whole outside system. */
const containerRelations = [
  ['operator', 'management', 'HTTPS'],
  ['operator', 'studio', 'HTTPS'],
  ['guest', 'guest-app', 'HTTPS (PWA)'],
  ['guest', 'wordpress-plugin', 'Books on the site'],
  ['management', 'api', 'JSON /api'],
  ['studio', 'api', 'JSON /api'],
  ['guest-app', 'api', 'JSON (guest-app plugin)'],
  ['wordpress-plugin', 'api', 'JSON /public/v1'],
  ['api', 'database', 'SQL'],
  ['api', 'plugins', 'loads, routes to'],
  ['plugins', 'database', 'SQL (own tables)'],
  ['control-plane-client', 'control-plane-server', 'JSON'],
  ['platform-operator', 'control-plane-client', 'HTTPS'],
  ['control-plane-server', 'api', 'provisions, licences'],
  ['api', 'ota', 'iCal in/out, mail intake'],
  ['plugins', 'qonto', 'payment links, webhook'],
  ['plugins', 'mollie', 'payments'],
  ['api', 'smtp', 'SMTP / IMAP'],
  ['api', 'google', 'Calendar sync'],
  ['plugins', 'meteo', 'alerts'],
  ['plugins', 'sowel', 'devices, portal'],
  ['api', 'github', 'release check, download'],
  ['wordpress-plugin', 'wordpress', 'runs inside'],
];

export const relations = { context: contextRelations, containers: containerRelations };

/* ------------------------------------------------------------------ L3: components (file groups) */

const SRC = 'server/src';
const U = `${SRC}/utils`;
const f = (dir, ...names) => names.map((n) => `${dir}/${n}`);

/**
 * Groups of one container name the files they own by globs; some wildcards overlap on purpose (a baby-bed util is both
 * « reservations » and « catalogue »). Where they do, the `precedence` list exported below, one per container, says who
 * wins. It is the ONLY tie-break: two components in different containers, or in a container without a declared order, still
 * fail `docs:check` (specs/tech/architecture-docs-site.md rule 2).
 */
const groups = (defs) => Object.fromEntries(defs.map(([id, paths]) => [id, { paths }]));

/* ---- API: business domains. Each list holds globs; a file matched twice or not at all fails `docs:check`. */

const reservationsPaths = [
  ...f(`${SRC}/routes`, 'reservations.js'),
  ...f(`${SRC}/controllers`, 'reservationsController.js', 'reservationCancellationController.js', 'upcomingReservationsController.js', 'stayProfileController.js', 'cancellationCompensationsController.js', 'propertyArrivalFactsController.js'),
  ...f(`${SRC}/models`, 'reservationsModel.js', 'reservationWritesModel.js', 'bookingLinesModel.js', 'bookingPaceModel.js', 'upcomingReservationsModel.js', 'stayClockModel.js', 'stayFactsModel.js', 'stayProfileModel.js', 'historyNamesModel.js', 'repairAmountsModel.js', 'cancellationCompensationsModel.js', 'propertyArrivalFactsModel.js', 'pricingInputModel.js', 'ports/**'),
  ...f(`${SRC}/routes`, 'today.js'),
  ...f(U, 'reservation*.js', 'stay*.js', 'arrival*.js', 'cancel*.js', 'capacity.js', 'defaultCapacity.js', 'bed*.js', 'babyBed*.js', 'changeover.js', 'checkout*.js', 'closedStayDates.js', 'closureConflicts.js', 'complement*.js', 'composed*.js', 'createdComplementRepair.js', 'departure*.js', 'endOfStay*.js', 'mid*.js', 'occupancy.js', 'heldOccupancyRows.js', 'supersededDuplicates.js', 'strictestMinNights.js', 'savePriceGuards.js', 'pendingStayItems.js', 'receptionView.js', 'sas*.js', 'newBookings.js', 'upcomingArrivals.js', 'attributionChannel.js', 'welcomePack.js', 'datesTaken*.js', 'blockedDates.js', 'cardOccurrences.js', 'dayEvents.js', 'ficheP*.js', 'lineRowTarget.js', 'manualPriceReview.js', 'removedLineContribs.js', 'storedCustomLines.js', 'storedLineContribs.js', 'storedLinkComponents.js', 'storedMoneySplit.js', 'storedReservationQuote.js', 'storedSummary.js', 'sessionMoveLock.js', 'sessionPlacement.js', 'sessionEquipment.js', 'sessionInvitation.js', 'sessionMailFacts.js', 'equipmentHandouts.js', 'insuranceOffer.js', 'extraGuestTiers.js', 'mealPortions.js', 'typedCounts.js', 'staleLinksOfStay.js'),
];

const pricingPaths = [
  `${U}/pricing/**`,
  ...f(U, 'pricing*.js', 'addOnPricing.js', 'quote*.js', 'directQuote.js', 'lineInputBounds.js', 'priceLineContributors.js', 'poolSeason.js', 'touristTax*.js', 'fichePricingNotices.js', 'stayDiscount*.js', 'stayTouristTaxInTotal.js', 'platformPriceCheck.js', 'promoCodes.js', 'cleaningOption*.js', 'extraSale.js'),
  ...f(`${SRC}/controllers`, 'touristTaxReportController.js'),
  ...f(`${SRC}/models`, 'touristTaxReportModel.js', 'tariffChangeJournalModel.js'),
  ...f(`${SRC}/constants`, 'stayProfileBuckets.js'),
];

const catalogueCodePaths = [
  ...f(`${SRC}/routes`, 'options.js', 'properties.js', 'resources.js'),
  ...f(`${SRC}/controllers`, 'optionsController.js', 'propertiesController.js', 'propertyIcalController.js', 'propertyOptionDefaultsController.js', 'resourcesController.js', 'extraSalesController.js'),
  ...f(`${SRC}/models`, 'optionsModel.js', 'catalogueWritesModel.js', 'propertiesModel.js', 'propertyOptionDefaultsModel.js', 'resourcesModel.js', 'resourceOtherUsesModel.js', 'extraSalesModel.js', 'linenItemsModel.js', 'breakfastModel.js', 'planningOptionCardsModel.js'),
  ...f(U, 'option*.js', 'property*.js', 'resource*.js', 'catalogueFormat.js', 'breakfast*.js', 'bathLinenGhostLine.js', 'bathMatSeed.js', 'bathroomLinenSeed.js', 'bedLinen*.js', 'babyBedResource.js', 'babyBedSupplement*.js', 'externalArticleFields.js', 'publicCatalogProjection.js', 'sale*.js', 'stockPeak.js', 'geoPosition.js', 'logoImage.js', 'cancellationInsuranceSeed.js', 'siteOptionLines.js', 'oneLineAddress.js', 'defaultOptions*.js', 'zeroBeds*.js'),
];

const clientsPaths = [
  ...f(`${SRC}/routes`, 'clients.js'),
  ...f(`${SRC}/controllers`, 'clientsController.js'),
  ...f(`${SRC}/models`, 'clientsModel.js', 'clientsWritesModel.js'),
  ...f(U, 'client*.js', 'draftClient.js', 'placeholderClient.js', 'contactParsing.js', 'deletionGuard.js', 'emailAddress.js'),
];

const financePaths = [
  ...f(`${SRC}/routes`, 'accounting.js', 'finance.js'),
  ...f(`${SRC}/controllers`, 'financeController.js', 'financeDataChecksController.js', 'platformMonthlyController.js', 'platformPenaltiesController.js', 'platformStatementController.js', 'vatRegimeController.js', 'refundObligationsController.js', 'refundsController.js'),
  ...f(`${SRC}/models`, 'financeDashboardModel.js', 'financeDataChecksModel.js', 'financeModel.js', 'platformMonthlyModel.js', 'platformPenaltiesModel.js', 'platformStatementModel.js', 'vat*.js', 'refundObligationsModel.js', 'refundsModel.js', 'refundInputModel.js'),
  `${U}/accounting/**`,
  ...f(U, 'finance*.js', 'nightRevenueMonths.js', 'vat*.js', 'fiscalYear.js', 'exerciseOverview.js', 'revenueGoals.js', 'yearOverYear.js', 'commission*.js', 'cash*.js', 'internalCash.js', 'invoice*.js', 'overpayment.js', 'refund*.js', 'ledger*.js', 'platformCommission.js', 'platformStatement*.js', 'platformPayout.js', 'platformMonthly.js', 'solde*.js', 'prepaid*.js', 'receipt*.js', 'splitReceived.js', 'revenue*.js'),
  ...f(`${SRC}/constants`, 'paymentLinks.js'),
];

const paymentsPaths = [
  ...f(`${SRC}/routes`, 'payments.js'),
  ...f(`${SRC}/controllers`, 'paymentSettlementsController.js', 'paymentsController.js', 'installmentsController.js', 'paymentDeactivationsAttentionController.js', 'standaloneSalesController.js', 'public/publicPaymentController.js'),
  ...f(`${SRC}/routes`, 'standaloneSales.js'),
  ...f(`${SRC}/models`, 'incomingPaymentsModel.js', 'installmentsModel.js', 'paymentLinksModel.js', 'paymentSettlementsModel.js', 'standalonePaymentsModel.js', 'standaloneSalesModel.js'),
  `${U}/qonto/**`,
  ...f(U, 'payment*.js', 'installment*.js', 'basketPayments.js', 'paid*.js', 'incomingPayments.js', 'expectedPayments.js', 'immediateTransactions.js', 'operationalCollection.js', 'standaloneSale*.js', 'directPaymentPolicy.js', 'transferReference.js', 'withdrawnPayments.js', 'retiredDevisLinks.js', 'publicDevisPaymentLink.js', 'publicPaymentMode.js', 'captureHandler.js', 'handlerPayload.js', 'forceItemContribsCapture.js', 'zeroDepositDeadlineCleanup.js', 'plugin{IncomingPayments,PaymentDeadlineDecorators,Reconciler,LedgerTranches,JournalEntries}.js', 'salePaymentReconciliation.js', 'resultRecorder.js', 'reauthGuard.js'),
];

const calendarPaths = [
  ...f(`${SRC}/routes`, 'calendar.js', 'calendarNotes.js', 'ical.js', 'planning.js', 'platforms.js', 'publicHolidays.js', 'establishmentClosures.js'),
  ...f(`${SRC}/controllers`, 'calendarController.js', 'calendarNotesController.js', 'icalController.js', 'planningController.js', 'platformsController.js', 'publicHolidaysController.js', 'establishmentClosuresController.js'),
  ...f(`${SRC}/models`, 'calendarModel.js', 'calendarNotesModel.js', 'icalCancellationModel.js', 'icalDateDriftModel.js', 'icalExportRangesModel.js', 'icalModel.js', 'planningAlertsModel.js', 'planningDaysModel.js', 'establishmentClosuresModel.js', 'platformsModel.js', 'platformsWritesModel.js', 'propertyIcalModel.js'),
  ...f(`${SRC}/constants`, 'platformColors.js'),
  ...f(U, 'ical*.js', 'planning*.js', 'platform*.js', 'frenchHolidays.js', 'calendarInvitation.js', 'safeFeedFetch.js', 'bookingHorizon.js', 'dateDays.js', 'establishmentClosuresValidation.js', 'dates*.js', 'parisDateTime.js', 'localDate.js', 'serverTimezone.js', 'platformIntakePort.js', 'cleaning*.js'),
];

const devisPaths = [
  ...f(`${SRC}/routes`, 'devis.js'),
  ...f(`${SRC}/controllers`, 'devisController.js'),
  ...f(`${SRC}/models`, 'devisModel.js', 'devisPaymentEventsModel.js'),
  ...f(U, 'devis*.js', 'pdfFonts.js', 'public*Token.js', 'publicLabels.js'),
];

const emailsPaths = [
  ...f(`${SRC}/routes`, 'emailMentions.js', 'emailPreferences.js', 'emailReadiness.js', 'emailSequence.js', 'emailTemplates.js', 'emailTexts.js', 'emails.js', 'push.js', 'stayTexts.js', 'translations.js', 'suggestedArticles.js'),
  ...f(`${SRC}/controllers`, 'emailMentionsController.js', 'emailReadinessController.js', 'emailSequenceController.js', 'emailTemplatesController.js', 'emailTextsController.js', 'emailsController.js', 'pushController.js', 'stayTextsController.js', 'translationsController.js', 'suggestedArticlesController.js', 'public/emailPreferencesController.js'),
  ...f(`${SRC}/models`, 'email*.js', 'guestEmailSendsModel.js', 'pushSubscriptionsModel.js', 'stayTextsModel.js', 'translationsModel.js', 'suggestedArticlesModel.js', 'outside*.js'),
  ...f(U, 'email*.js', 'guestEmail*.js', 'guestAppLinkMail.js', 'push*.js', 'notification*.js', 'mail*.js', 'accountMailer.js', 'send*.js', 'translation*.js', 'defaultTranslations.js', 'defaultEmailTemplates*.js', 'template*.js', 'text*.js', 'social*.js', 'smtp*.js', 'autoSendPolicy.js', 'previewTags.js', 'sequenceRenderContext.js', 'outside*.js', 'invoiceMail.js', 'siteQuoteMail.js', 'bodyText.js', 'vapid.js', 'scheduledPushPass.js', 'arrivalDeparturePushRunner.js', 'breakfastPushRunner.js', 'cancellationKeptForEmail.js', 'suggestedArticles.js', 'sessionMailFacts.js', 'platformMail.js', 'stayContentContext.js', 'colorContrast.js', 'moneyExpression.js', 'migrate{ArrivalReminderJ2,CancellationNotice*,CgvLinkCondition,ConfirmationCgvLink,DatesUnavailableNoticeAnchor,DepositReminderAnchor,GuestEmailSequence,InstallmentTemplateAnchor,J2*,J7*,PaymentTemplatesToManual,Session*,ValidUntilSentence,MealPortionQuantities}.js'),
];

const settingsPaths = [
  ...f(`${SRC}/routes`, 'auth.js', 'settings.js', 'system.js', 'users.js', 'onboarding.js', 'subscription.js', 'supportAccess.js', 'terms.js', 'plugins.js', 'dashboard.js'),
  ...f(`${SRC}/controllers`, 'authController.js', 'settingsController.js', 'settingsSummaryController.js', 'systemController.js', 'usersController.js', 'onboardingController.js', 'passwordResetController.js', 'supportAccessController.js', 'termsController.js', 'twoFactorController.js', 'versionController.js', 'dashboardController.js', 'dashboardAttentionController.js', 'welcomePackController.js', 'pluginsController.js', 'pluginsAttentionController.js'),
  ...f(`${SRC}/models`, 'settingsModel.js', 'settingsLegacyColumnsModel.js', 'usersModel.js', 'onboardingModel.js', 'passwordResetModel.js', 'sessionsModel.js', 'supportAccessModel.js', 'termsModel.js', 'twoFactorModel.js', 'updateStateModel.js', 'pluginsModel.js', 'pluginSettingsModel.js', 'pluginProvisioningModel.js'),
  ...f(`${SRC}/constants`, 'authDefaults.js', 'onboardingQuestions.js', 'roles.js', 'updatePhases.js'),
  ...f(U, 'accountSecurity*.js', 'appVersion.js', 'dashboardAttention.js', 'encryption.js', 'firstAdmin.js', 'licence.js', 'lockfileProvenance.js', 'passwordGenerator.js', 'passwordHash.js', 'planQuota.js', 'processRestart.js', 'release*.js', 'secur*.js', 'settings*.js', 'support*.js', 'terms*.js', 'totp.js', 'update*.js', 'localEnv.js', 'semver*.js', 'proofOfWork*.js', 'deviceTrust.js', 'rateLimiter.js', 'httpsBootstrap.js', 'proxySecret.js', 'bodyParserRefusal.js', 'inputLimits.js', 'uploadSafety.js', 'httpError.js'),
];

const dbPaths = [
  `${SRC}/database.js`,
  ...f(U, 'dbBackup.js', 'dbHygiene.js', 'migrationLedger.js', 'schemaFloor.js', 'instancePaths.js', 'deploymentPaths.js', 'testOnlyKeys.js', 'testProcessIsolation.js', '*Migration.js', 'migrate*.js', 'stale*.js', 'backfill*.js', '*Backfill.js', 'storedSaleFigures.js'),
];

/** The composition root of the database: bootstrap and every boot migration (rule 8) may import any domain. */
const bootPaths = [`${SRC}/db/**`, `${SRC}/migrations/**`];

const pluginHostPaths = [
  ...f(`${SRC}/plugins`, 'host.js', 'index.js', 'loader.js', 'manifest.js', 'packageStore.js', 'registryClient.js', 'sdk/**'),
  ...f(`${SRC}/studio`, '**'),
  ...f(U, 'plugin*.js'),
  ...f(`${SRC}/constants`, 'plugins.js'),
  ...f(`${SRC}/middleware`, 'requirePlugin.js', 'requireSelfManagedPlugins.js'),
];

const httpEntryPaths = [
  `${SRC}/index.js`,
  ...f(`${SRC}/middleware`, '*.js'),
  ...f(`${SRC}/assets`, '**'),
  ...f(`${SRC}/controllers`, 'public/publicHttp.js'),
];

/** Domain-specific utils are listed above; the cross-cutting remainder is the `shared-utils` component. */
const api = groups([
  ['persistence', dbPaths],
  ['boot', bootPaths],
  ['http-entry', httpEntryPaths],
  ['plugin-host', pluginHostPaths],
  ['settings-system', settingsPaths],
  ['devis', devisPaths],
  ['clients', clientsPaths],
  ['calendar-ical', calendarPaths],
  ['payments', paymentsPaths],
  ['finance', financePaths],
  ['pricing', pricingPaths],
  ['emails', emailsPaths],
  ['catalogue', catalogueCodePaths],
  ['reservations', reservationsPaths],
]);

/* ---- Management app: page groups. */

const C = 'client/src';
const clientGroups = {
  reservation: [
    `${C}/pages/{ReservationPage,ReservationsUpcomingPage}.jsx`,
    `${C}/components/{reservation,fiche,sas}/**`,
    `${C}/components/{Reservation*,Lazy{Fiche,Sale}Components,ficheBundle,SasLaunchButton,StaySalesSection,PricingSummary,StickyTotal*,StandaloneSale*,TenderLines,PaymentMarkForm,ExtraGuestRow,ExtraSalesPanel,ExternalSaleFields,DatesTaken*,NextArrivalBlock,NewReservationsAlert,PlatformPriceCard,HistoryPanel,AdvancedDetails,StayEventBody,SalePaymentLink,SaleDetailList,ConflictList,InstallmentPlan*,TypedCount*,QuantityField,ScheduleLines,AmountsToUpdateAlert,RepairedReservationNumbersAlert,BreakfastPrepDialog,PrintSheetsDialog}.jsx`,
    `${C}/utils/{applyQuoteToForm,arrivalLineKey,bookingFormHydration,ficheQuoteBody,ficheVersion,midStayNoteAccess,complementDeferralAccess,reservationConflicts,reservationTimeConflict,stayComposition,stayDates,sasDeepLink,welcomePackApply,liveRecord,optionTypedCount,optionGroups,devisPrefill,devisPath}.js`,
    `${C}/hooks/{useSasDeepLink,useWelcomePack,useComposedOptionDefaults,useComposedWelcomePack,useDepartureFromMinNights,useLatestPreview,useMoneyCommit,usePaymentLedgerPanels,useOutsideSellability}.{js,jsx}`,
    `${C}/constants/{complements,extraSale,installmentStrings,pricingSummaryStrings,printSheets,receptionSasLock,reservationLock,stayDates,stayProfile,tenderMethods}.js`,
    `${C}/setup{FicheChunks,LateSaleChunks}.js`,
  ],
  clients: [
    `${C}/pages/ClientsPage.jsx`,
    `${C}/components/Client*.jsx`,
    `${C}/utils/{clientDraft,resolveDuplicateClient}.js`,
    `${C}/constants/clientsDirectory.js`,
    `${C}/hooks/usePostalCodeCities.js`,
  ],
  finance: [
    `${C}/pages/{FinancePage,PlatformMonthlyPage,CompensationsPage,TouristTaxPage}.jsx`,
    `${C}/components/finance/**`,
    `${C}/components/{Finance*,Platform{MonthlyChart,MonthlyTable,Ranking},Ledger*,Operational*,Payment{Deadlines,sReceived,Deactivations}Alert,Cash*,Vat*,Trend*,Tourist*,Pace*,BookingPaceCard,Monthly*,AlignedDailyCumulativeCharts,CumulativeMonthCalendar,Chart*,Lazy{Report}Charts,LazyReportCharts,Insight*,Threshold*,SmallMultiples*,Year*,NoComparison*,Cancellation*,InvoicePdfDialog,InvoiceMailDialog,InvoiceAttachmentBlock,IncomingPayments*,TransactionRef,BankTranches,ShareTable,DataChecksPanel,CollectionStatusCell}.jsx`,
    `${C}/utils/{chartColors,comparisonPill,platformMonthlyFormat,platformTouristTaxPrefill,reportChart}.js`,
    `${C}/pages/{ReportGrammarPreview.jsx,reportGrammarFixtures.js}`,
    `${C}/constants/{financeDefinitions,financeMenu,paymentDeadlines,paymentLinks,platformMonthly,touristTaxReport,vatRegime}.js`,
    `${C}/hooks/{useVatRegime,useExternalVatRates}.js`,
  ],
  planning: [
    `${C}/pages/{CalendarPage,PlanningPage}.jsx`,
    `${C}/components/{Calendar*,Planning*,Month{Day,Jump,Year}*,Day*,InfiniteMonthScroller,MiniPlanningStrip,SlotPickerGrid,OccurrenceGrid,FoldedDayList,UpcomingEventsList,DepartureMiniRow,OptionDayCard,IcalExportCard,IcalCancellationAlert,IcalDateDriftAlert,PeriodSelector,RelativeDayField,TimeField}.jsx`,
    `${C}/utils/{calendarDaySummary,calendarLayout,calendarVisuals,cardOccurrences,closureCalendar,monthStamps,periodWindow,planningDayOrder,planningDayTasks,planningTimeline,dateHorizon,isoDay}.js`,
    `${C}/hooks/{useDayMarkers,useInfiniteEdgeScroll,useInfiniteMonthScroll,useMonthDataCache,usePlanningTimeline,useSteadyMonthFeed,useServerToday}.js`,
    `${C}/constants/{calendarMenu,dateHorizon,months,planningCopy,timeOptions}.js`,
  ],
  devis: [
    `${C}/pages/DevisPage.jsx`,
    `${C}/components/{Devis*,reservation/Devis*}.jsx`,
  ],
  emails: [
    `${C}/pages/{EmailHistoryPage,EmailTemplatesPage}.jsx`,
    `${C}/components/{Email*,MentionEditor,Variable*,Token*,Language*,SandboxedHtmlFrame,ArchivedHtmlDialog,MarkdownEditorField,TranslationCatalogueCard,Suggested*,ArticleChecklistPicker}.jsx`,
    `${C}/constants/{emailNames,emailSendErrors}.js`,
    `${C}/hooks/useSmtpDetection.js`,
  ],
  settings: [
    `${C}/pages/settings/**`,
    `${C}/pages/{PluginsPage,UserManagementPage}.jsx`,
    `${C}/components/{Settings*,Plugin*,Update*,AppVersionBadge,SupportAccess*,SupportSessionBar,PublicSiteOriginCard,Subscription*,Maintenance*,TermsAcceptance*,SelfProfileSection,LogoUpload,SocialLinksField,ImageDropField}.jsx`,
    `${C}/utils/settingsSearch.js`,
    `${C}/hooks/{useAppUpdate,usePlugins,useSettingsForm,useCheckOnReturn}.js`,
    `${C}/constants/{plugins,roles,settingsKeywords,settingsMenu}.js`,
  ],
  catalogue: [
    `${C}/pages/{PropertiesPage,PropertyDetail,PropertyPricingSeasonsPage,SeasonsClosuresPage,EstablishmentClosuresPage,OptionsPage,OptionsResourcesPage,ResourcesPage,StayProfilePage}.jsx`,
    `${C}/pages/options/**`,
    `${C}/components/property/**`,
    `${C}/components/{Option*,Property*,Resource*,Platform{ColorPicker,Chip},AddProductDialog,Bed*,Baguette*,Wheat*,Breakfast*}.jsx`,
    `${C}/constants/{optionsResourcesTexts,platforms,offersMenu}.js`,
    `${C}/hooks/{usePlatforms,useCrudResource}.js`,
  ],
  dashboard: [
    `${C}/pages/Dashboard.jsx`,
    `${C}/components/{Attention*,Insight*,attentionSubjects,HeaderPill,StatusCard,Today*,StandaloneSalesTodayCard,PaymentsReceivedAlert,Update*Alert,Vat*Alert,FinanceDataChecksCard,EmailPendingAlert,EmailReadinessAlert,TwoFactorNudgeCard}.{js,jsx}`,
    `${C}/hooks/useAttention.js`,
  ],
  auth: [
    `${C}/pages/{LoginPage,ForgotPasswordPage,ResetPasswordPage,ForcedPasswordChangePage,OnboardingPage,AccountPage}.jsx`,
    `${C}/components/{Auth*,Password*,SecondFactor*,OneTimeCode*,BackupCodes*,TwoFactor*,ChangePasswordForm,Reauth*,AccountFormDialog,Onboarding*,SecretRevealField,MaskedTextField}.jsx`,
    `${C}/hooks/useAuth.jsx`,
    `${C}/constants/twoFactor.js`,
    `${C}/utils/onboardingRoute.js`,
  ],
  shell: [
    `${C}/{api,theme}.js`,
    `${C}/push/**`,
    `${C}/plugins/{index,runtime,hostModules,runtimeModules}.js`,
    `${C}/plugins/sdk/**`,
    `${C}/constants/{appEvents,navMenu}.js`,
    `${C}/components/{PageActionBar,PageBarFallback,PageTabs,LazyPage,ErrorBoundary,NotFoundPage,ScrollToTop,DialogProvider,dialogDismissContext}.{js,jsx}`,
    `${C}/utils/{pagePreload,navigation,guardedNavigation,backGuard,withReturnTo}.js`,
    `${C}/hooks/{usePageTitle,useDynamicFavicon,useReturnTo,useDirtyFormGuard,useUnsavedGuard,useKeepInPlace}.{js,jsx}`,
    `${C}/utils/setFavicon.js`,
  ],
};
const orderedClient = groups(['auth', 'shell', 'settings', 'devis', 'dashboard', 'clients', 'planning', 'catalogue', 'finance', 'emails', 'reservation'].map((k) => [k, clientGroups[k]]));

/* ---- Server plugins: one component per plugin (server code, and its management UI in client/src/plugins/<id>). */

const pluginDefs = [
  ['accounting-export', 'Accounting export', 'Journal and sales exports for the accountant, per period.'],
  ['airbnb-intake', 'Airbnb intake', 'Reads Airbnb notification e-mails and proposes the reservation fiche.'],
  ['booking-intake', 'Booking.com intake', 'Reads Booking.com notification e-mails and proposes the reservation fiche.'],
  ['domain-privatization', 'Domain privatisation', 'Sells the whole domain: multi-property stays and their options.'],
  ['gate-access', 'Gate access', 'Guest keys and codes for the gate and the home, through the home-automation hub.'],
  ['gift-vouchers', 'Gift vouchers', 'Gift voucher campaigns, sale on the site, redemption and merchant cards.'],
  ['gites-de-france-intake', 'Gîtes de France intake', 'Reads Gîtes de France notification e-mails and proposes the reservation fiche.'],
  ['google-calendar', 'Google Calendar', 'Syncs stays to a Google calendar through OAuth.'],
  ['google-vacation-rentals', 'Google Vacation Rentals', 'Publishes the Google Vacation Rentals feed.'],
  ['guest-app', 'Guest app server', 'Server side of the guest stay app and the studio: booklet, bath, heating, orders, gate, media.'],
  ['hourly-resources', 'Hourly resources', 'Bookable sessions (hot tub): availability, sessions, pricing, SAS steps, push reminders.'],
  ['linen', 'Linen & laundry', 'Linen stock, laundry weekday, bed linen adequacy.'],
  ['neat', 'Neat', 'Insurance cancellation offer integration.'],
  ['online-payment', 'Online payment', 'Qonto and Mollie payment links, webhook, poll job, reconciliation and invoices.'],
  ['promo-codes', 'Promo codes', 'Promotional codes and their rules.'],
  ['sas', 'Arrival & departure SAS', 'Guided check-in / check-out wizard: recap, billables, commit through the core.'],
  ['school-holidays', 'School holidays', 'French school-holiday calendar used by pricing and closures.'],
  ['tariff-recipes', 'Tariff recipes', 'JSON tariff recipes: seasons, discounts, minimum stays, closures.'],
  ['weather-alerts', 'Weather alerts', 'Météo-France vigilance alerts for the operator.'],
  ['website-booking', 'Website booking', 'The public API behind the WordPress plugin: catalogue, quote, booking request, payment start.'],
];

const pluginComponents = pluginDefs.map(([id, name, description]) => ({
  id,
  container: 'plugins',
  name,
  description,
  paths: [`${SRC}/plugins/${id}/**`, `${C}/plugins/${id}/**`],
  except: id === 'guest-app' ? [`${SRC}/plugins/guest-app/apps/**`] : [],
}));

export const components = [
  /* API */
  { id: 'http-entry', container: 'api', name: 'HTTP entry & middleware', description: 'Express bootstrap, route mounting, authentication, roles, subscription gate, rate limits, static assets.', ...api['http-entry'] },
  { id: 'reservations', container: 'api', name: 'Reservations', description: 'The reservation fiche: stay, prices snapshot, capacity, arrival SAS data, cancellation, history, upcoming stays.', ...api.reservations },
  { id: 'pricing', container: 'api', name: 'Pricing & tourist tax', description: 'The pricing engine (pipeline of steps, articles, discounts, VAT, tourist tax) and stored price figures.', ...api.pricing },
  { id: 'catalogue', container: 'api', name: 'Properties, options & resources', description: 'Properties, options, resources, seasons-related defaults, linen items and breakfast.', ...api.catalogue },
  { id: 'clients', container: 'api', name: 'Clients', description: 'Client records, duplicate detection, contact parsing, deletion guards.', ...api.clients },
  { id: 'finance', container: 'api', name: 'Finance & accounting', description: 'Finance dashboards, ledger, VAT regimes, platform statements, refunds, accounting books and exports.', ...api.finance },
  { id: 'payments', container: 'api', name: 'Payments', description: 'Payment links, incoming payments, installments, settlements, standalone sales, Qonto client.', ...api.payments },
  { id: 'calendar-ical', container: 'api', name: 'Calendar, planning & iCal', description: 'Calendar and planning data, platforms, iCal import with the anti-overbooking guard and iCal export.', ...api['calendar-ical'] },
  { id: 'devis', container: 'api', name: 'Devis', description: 'Quotes as reservation rows (kind devis), validity, PDF, public token.', ...api.devis },
  { id: 'emails', container: 'api', name: 'E-mails & notifications', description: 'Templates, sequences, send log, SMTP, push notifications, translations.', ...api.emails },
  { id: 'settings-system', container: 'api', name: 'Settings, users & system', description: 'Settings (encrypted secrets), users, auth and two-factor, support access, dashboard, self-update.', ...api['settings-system'] },
  { id: 'persistence', container: 'api', name: 'Persistence & migrations', description: 'database.js (opens the handle), backups, hygiene, the migrations ledger.', ...api.persistence },
  { id: 'boot', container: 'api', name: 'Database bootstrap & migrations', description: 'Composition root of the database: db/bootstrap.js replays schema.sql and runs the boot migrations of migrations/ (and its steps/) once per handle, called by every entry point.', ...api.boot },
  { id: 'plugin-host', container: 'api', name: 'Plugin host & SDK', description: 'Loads plugins, hands them the SDK (routes, events, core services), registry client, studio subjects.', ...api['plugin-host'] },
  { id: 'shared-utils', container: 'api', name: 'Shared utilities', description: 'Cross-cutting helpers used by every domain: text, money, dates, CSV, formatting.', paths: f(U, 'bookingPace.js', 'csv.js', 'dateFr.js', 'searchText.js', 'statementCache.js') },

  { id: 'cli-scripts', container: 'api', name: 'Operator scripts', description: 'One-off command-line scripts: first admin, password reset, seeds, plugin package switch, diagnostics.', paths: ['server/scripts/**'], except: ['server/scripts/run-scheduled-passes.js'] },

  /* Scheduled passes: a component of the API container (same process) */
  { id: 'passes', container: 'api', name: 'Scheduled passes & tasks', description: 'Composition root of the timers, run inside the API process: iCal auto-sync, e-mail sequence runner, payment poll, history purge, update check, and the one-off boot tasks.', paths: [`${SRC}/scheduledTasks.js`, `${SRC}/tasks/**`, 'server/scripts/run-scheduled-passes.js'] },

  /* Management app */
  { id: 'app', container: 'management', name: 'App & router', description: 'The only place that knows every page group: App.jsx (routes, lazy pages) and the entry point.', paths: [`${C}/{App,index}.jsx`] },
  { id: 'shell', container: 'management', name: 'App shell & navigation', description: 'Router, theme, API client, push registration, page action bar, lazy pages, navigation guards.', ...orderedClient.shell },
  { id: 'reservation-ui', container: 'management', name: 'Reservation fiche', description: 'The reservation page, its sections, price summary, payment ledger and the arrival/departure SAS screens.', ...orderedClient.reservation },
  { id: 'clients-ui', container: 'management', name: 'Clients', description: 'Client directory, form fields, history and cleanup.', ...orderedClient.clients },
  { id: 'finance-ui', container: 'management', name: 'Finance', description: 'Finance dashboard and charts, platform monthly, tourist tax, compensations, invoices.', ...orderedClient.finance },
  { id: 'planning-ui', container: 'management', name: 'Calendar & planning', description: 'Calendar month grid, planning timeline, day agenda, iCal alerts.', ...orderedClient.planning },
  { id: 'devis-ui', container: 'management', name: 'Devis', description: 'Quote list page and quote-specific pieces.', ...orderedClient.devis },
  { id: 'emails-ui', container: 'management', name: 'E-mails', description: 'Templates editor, history, compose and preview dialogs.', ...orderedClient.emails },
  { id: 'settings-ui', container: 'management', name: 'Settings & plugins', description: 'Settings pages, plugin management, system update, users, support access.', ...orderedClient.settings },
  { id: 'catalogue-ui', container: 'management', name: 'Properties & catalogue', description: 'Properties, seasons and closures, options and resources editors.', ...orderedClient.catalogue },
  { id: 'dashboard-ui', container: 'management', name: 'Dashboard & attention', description: 'Home dashboard and the attention inbox.', ...orderedClient.dashboard },
  { id: 'auth-ui', container: 'management', name: 'Account & sign-in', description: 'Login, password reset, onboarding, two-factor, account page.', ...orderedClient.auth },
  { id: 'ui-kit', container: 'management', name: 'Shared UI kit', description: 'Generic components, hooks, constants and utilities reused across pages.', paths: [`${C}/{components,hooks,utils,constants}/**`] },

  /* Server plugins */
  ...pluginComponents,

  /* Guest app */
  { id: 'guest-pages', container: 'guest-app', name: 'Pages & routing', description: 'The guest\'s screens: home, bath plan, heating, shop, orders, places, gate.', paths: [`${SRC}/plugins/guest-app/apps/guest/src/{App,main}.jsx`, `${SRC}/plugins/guest-app/apps/guest/src/pages/**`] },
  { id: 'guest-components', container: 'guest-app', name: 'Components', description: 'Tiles, blocks, cards, sliders and widgets of the guest app.', paths: [`${SRC}/plugins/guest-app/apps/guest/src/components/**`] },
  { id: 'guest-state', container: 'guest-app', name: 'Hooks, services & i18n', description: 'Session and cart hooks, API services, translations, theme, chunk loading.', paths: [`${SRC}/plugins/guest-app/apps/guest/src/{hooks,services,utils,constants,i18n}/**`, `${SRC}/plugins/guest-app/apps/guest/src/{theme,chunks}.js`, `${SRC}/plugins/guest-app/apps/guest/public/sw.js`] },

  /* Studio app */
  { id: 'studio-shell', container: 'studio', name: 'Shell & pages', description: 'The studio\'s shell, pages list, page editor and subject screens.', paths: [`${SRC}/plugins/guest-app/apps/studio/src/{App,main}.jsx`, `${SRC}/plugins/guest-app/apps/studio/src/preview/**`] },
  { id: 'studio-components', container: 'studio', name: 'Editors & fields', description: 'Block editors, field renderers, media picker, phone preview.', paths: [`${SRC}/plugins/guest-app/apps/studio/src/components/**`] },
  { id: 'studio-state', container: 'studio', name: 'Hooks, services & utils', description: 'Studio hooks, API service and helpers.', paths: [`${SRC}/plugins/guest-app/apps/studio/src/{hooks,services,utils,constants}/**`] },

  /* Control plane */
  { id: 'cp-fleet', container: 'control-plane-server', name: 'Fleet & instances', description: 'Provisioning, process and proxy drivers, health probes, fleet updates, backups and restore checks.', paths: ['control-plane/server/src/{routes/fleet,controllers/fleetController,models/hostingModel,models/provisioningModel,tasks/**}.js', 'control-plane/server/src/utils/{drivers/**,instances,instanceEnv,instanceFiles,provisioner,lifecycle,health,hostAlerts,hostView,fleetUpdater,sqliteBackup,restoreVerifier,eraser,exporter,moduleStates,pluginInstaller}.js', 'control-plane/server/src/{tasks/**,routes/exports}.js'] },
  { id: 'cp-customers', container: 'control-plane-server', name: 'Customers, licences & billing', description: 'Customers, plans, signed licences (Ed25519), invoices and Qonto billing, alerts.', paths: ['control-plane/server/src/{controllers/{customers,customerModules,billing,alerts,catalogue}Controller,models/{customers,customerPlugins,invoices,catalogue,qontoSettings,audit}Model,routes/payments}.js', 'control-plane/server/src/utils/{licenceIssuer,qontoBilling,money,days,clock,directory}.js'] },
  { id: 'cp-registry', container: 'control-plane-server', name: 'Registry & releases', description: 'The plugin registry, shared releases, release signing checks.', paths: ['control-plane/server/src/{routes/registry,models/directoryModel}.js', 'control-plane/server/src/utils/{registryStore,releases,releaseSigningCheck,gf}.js', 'control-plane/server/scripts/**'] },
  { id: 'cp-core', container: 'control-plane-server', name: 'Console core & access', description: 'Express app, database, operators and login, mailer, templates, support access, secrets.', paths: ['control-plane/server/src/{app,context,database,index}.js', 'control-plane/server/src/{controllers/{auth,login,support,templates}Controller,models/{emails,meta,operators}Model,routes/{auth,console,public}}.js', 'control-plane/server/src/middleware/**', 'control-plane/server/src/utils/{bodyText,bootConfig,firstAdmin,httpError,loginPage,mailer,secrets,sendRooted,slug,templates}.js'] },
  { id: 'cp-ui-pages', container: 'control-plane-client', name: 'Pages', description: 'Fleet, customer, catalogue, versions, registry, e-mail templates, login and profile pages.', paths: ['control-plane/client/src/{App,main}.jsx', 'control-plane/client/src/pages/**'] },
  { id: 'cp-ui-components', container: 'control-plane-client', name: 'Components & API client', description: 'Console navigation, plan matrix, provisioning steps, lifecycle chips and the API client.', paths: ['control-plane/client/src/{components/**,api.js}'] },

  /* WordPress plugin */
  { id: 'wp-core', container: 'wordpress-plugin', name: 'Plugin core', description: 'Bootstrap, settings, REST proxy, API client, cache, language, redirects, updater.', paths: ['integrations/wordpress/guestflow-booking/guestflow-booking.php', 'integrations/wordpress/guestflow-booking/uninstall.php', 'integrations/wordpress/guestflow-booking/includes/class-gf-{plugin,settings,rest-proxy,api-client,cache,language,redirects,updater}.php'] },
  { id: 'wp-blocks', container: 'wordpress-plugin', name: 'Blocks & shortcodes', description: 'Gutenberg blocks (booking, calendar, properties, gift vouchers, sessions) and shortcodes.', paths: ['integrations/wordpress/guestflow-booking/includes/class-gf-{blocks,shortcodes}.php', 'integrations/wordpress/guestflow-booking/blocks/**'] },
  { id: 'wp-assets', container: 'wordpress-plugin', name: 'Front-end scripts', description: 'Funnel, voucher, contact form and proof-of-work scripts that run in the visitor\'s browser.', paths: ['integrations/wordpress/guestflow-booking/assets/**'] },
];

/**
 * Dependency order (specs/tech/architecture-boundaries.md rules 2 and 10), lowest rank first, one list per layered group of
 * components. A rank is `{ ids }`: the component keys (`<container>/<id>`) it holds. A file may import its own component, a
 * component of its own rank (unless `peers: false`) and any rank below; an import of a higher rank is a violation, tolerated
 * only through `baseline.json`. `roots: true` marks composition roots: their files may import anything.
 */
const pageGroups = ['dashboard-ui', 'devis-ui', 'auth-ui', 'settings-ui', 'clients-ui', 'planning-ui', 'catalogue-ui', 'finance-ui', 'emails-ui', 'reservation-ui'];
export const layers = {
  server: [
    { ids: ['api/shared-utils'] },
    { ids: ['api/persistence'] },
    { ids: ['api/settings-system'] },
    { ids: ['api/clients'] },
    { ids: ['api/catalogue'] },
    { ids: ['api/pricing'] },
    { ids: ['api/reservations'] },
    { ids: ['api/payments'] },
    { ids: ['api/finance'] },
    { ids: ['api/emails'] },
    { ids: ['api/devis'] },
    { ids: ['api/calendar-ical'] },
    { ids: ['api/plugin-host'] },
    { ids: pluginDefs.map(([id]) => `plugins/${id}`) },
    { ids: ['api/http-entry', 'api/passes', 'api/cli-scripts', 'api/boot'], roots: true },
  ],
  management: [
    { ids: ['management/ui-kit'] },
    { ids: ['management/shell'] },
    { ids: pageGroups.map((id) => `management/${id}`), peers: false },
    { ids: ['management/app'], roots: true },
  ],
};

/**
 * Owner component of every core table of `server/src/schema.sql` (rule 5): the only component whose files may INSERT, UPDATE,
 * DELETE or REPLACE it, apart from migrations and database.js. Component keys.
 */
const owners = (component, tables) => tables.map((t) => [t, `api/${component}`]);
export const tableOwners = Object.fromEntries([
  ...owners('settings-system', ['app_settings', 'users', 'sessions', 'user_roles', 'terms_draft', 'terms_versions', 'terms_acceptances']),
  ...owners('clients', ['clients']),
  ...owners('catalogue', ['properties', 'property_options', 'property_option_defaults', 'property_option_prices', 'property_option_bath_mats', 'property_resource_prices', 'options', 'resources', 'resource_properties', 'linen_priced_items', 'documents', 'pricing_rules']),
  ...owners('pricing', ['tourist_tax_fall_entries']),
  ...owners('reservations', ['reservations', 'reservation_nights', 'reservation_options', 'reservation_custom_options', 'reservation_resources', 'reservation_history', 'repair_amounts', 'cancellation_compensations']),
  ...owners('payments', ['payment_links', 'payment_settlements', 'payment_tenders', 'reservation_installments']),
  ...owners('finance', ['reservation_refunds', 'reservation_refund_lines']),
  ...owners('emails', ['email_log', 'email_manual_queue', 'email_templates', 'translation_entries', 'translation_values', 'push_subscriptions', 'user_push_prefs']),
  ...owners('calendar-ical', ['calendar_notes', 'establishment_closures', 'platforms', 'dates_taken_notices', 'ical_cancellation_alerts', 'ical_date_drift_alerts', 'ical_import_events', 'ical_export_ranges', 'ical_export_tombstones', 'ical_superseded_events', 'ical_sources', 'ical_tokens']),
  ...owners('persistence', ['migrations']),
]);

/**
 * Tie-break between components of the same container that claim the same file by wildcard, winner first.
 * Anything not listed here (or claimed across containers) must be disambiguated with `paths` / `except` instead.
 */
export const precedence = {
  api: ['payments', 'plugin-host', 'http-entry', 'clients', 'settings-system', 'devis', 'emails', 'finance', 'pricing', 'catalogue', 'reservations', 'calendar-ical', 'persistence', 'boot', 'shared-utils'],
  management: ['dashboard-ui', 'devis-ui', 'auth-ui', 'shell', 'settings-ui', 'clients-ui', 'planning-ui', 'catalogue-ui', 'finance-ui', 'emails-ui', 'reservation-ui', 'ui-kit'],
};

/* ------------------------------------------------------------------ L4: key flows (checked against the code, rule 5) */

const WEBSITE = 'server/src/plugins/website-booking';
const LINKS = 'server/src/domains/payments/controllers/public/publicPaymentController.js';

export const sequences = [
  {
    id: 'direct-booking',
    title: 'Direct booking from the website',
    description: 'A guest requests a stay on the WordPress site: the plugin proxies to the public API, the request becomes a devis (a reservation row of kind devis) and the quote e-mail goes out after a short grace window.',
    home: 'plugins/website-booking',
    participants: ['guest', 'wordpress-plugin', 'integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php', `${WEBSITE}/controllers/publicBookingRequestController.js`, 'server/src/domains/clients/models/clientsModel.js', 'server/src/domains/devis/models/devisModel.js', `${WEBSITE}/quoteMail.js`, 'smtp'],
    steps: [
      { from: 'guest', to: 'wordpress-plugin', text: 'Submits the booking funnel' },
      { from: 'wordpress-plugin', to: 'integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php', text: 'REST call from the page', fn: 'post_booking_request' },
      { from: 'integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php', to: `${WEBSITE}/controllers/publicBookingRequestController.js`, text: 'POST /public/v1/booking-requests (proof of work, rate limit)', fn: 'create', http: true },
      { from: `${WEBSITE}/controllers/publicBookingRequestController.js`, to: 'server/src/domains/clients/models/clientsModel.js', text: 'Resolves or creates the client by e-mail', fn: 'insert' },
      { from: `${WEBSITE}/controllers/publicBookingRequestController.js`, to: 'server/src/domains/devis/models/devisModel.js', text: 'Creates the devis with the engine quote', fn: 'create' },
      { from: `${WEBSITE}/controllers/publicBookingRequestController.js`, to: `${WEBSITE}/quoteMail.js`, text: 'Arms the quote e-mail (grace window)', fn: 'arm' },
      { from: `${WEBSITE}/quoteMail.js`, to: 'smtp', text: 'Sends the quote when the window closes', fn: 'flushDue', file: `${WEBSITE}/quoteMail.js` },
      { from: 'smtp', to: 'guest', text: 'Quote e-mail with the payment link' },
    ],
  },
  {
    id: 'online-payment',
    title: 'Online payment of a link',
    description: 'The guest pays a devis or reservation through a Qonto payment link; the webhook (and a poll job as safety net) turns the paid link into a recorded payment and a confirmation.',
    home: 'plugins/online-payment',
    participants: ['guest', 'wordpress-plugin', LINKS, 'server/src/domains/payments/utils/publicDevisPaymentLink.js', 'server/src/domains/payments/utils/paymentRequestService.js', 'server/src/plugins/online-payment/provider.js', 'qonto', 'server/src/plugins/online-payment/webhookController.js', 'server/src/domains/payments/utils/paymentPollRunner.js', 'database'],
    steps: [
      { from: 'guest', to: 'wordpress-plugin', text: 'Chooses to pay' },
      { from: 'wordpress-plugin', to: LINKS, text: 'POST /public/v1/booking-requests/:id/pay', fn: 'pay' },
      { from: LINKS, to: 'server/src/domains/payments/utils/publicDevisPaymentLink.js', text: 'Re-derives the amount from the saved devis', fn: 'ensureLink' },
      { from: 'server/src/domains/payments/utils/publicDevisPaymentLink.js', to: 'server/src/domains/payments/utils/paymentRequestService.js', text: 'Mints or reuses the link', fn: 'ensurePaymentLink' },
      { from: 'server/src/domains/payments/utils/paymentRequestService.js', to: 'server/src/plugins/online-payment/provider.js', text: 'Asks the provider for a payment link', fn: 'createLink' },
      { from: 'server/src/plugins/online-payment/provider.js', to: 'qonto', text: 'Creates the payment link' },
      { from: 'qonto', to: 'guest', text: 'Hosted payment page' },
      { from: 'guest', to: 'qonto', text: 'Pays by card' },
      { from: 'qonto', to: 'server/src/plugins/online-payment/webhookController.js', text: 'Webhook: payment paid', fn: 'handleWebhook' },
      { from: 'server/src/plugins/online-payment/webhookController.js', to: 'server/src/domains/payments/utils/paymentPollRunner.js', text: 'Reads the payment, books it', fn: 'processPaidLink' },
      { from: 'server/src/domains/payments/utils/paymentPollRunner.js', to: 'database', text: 'Records the payment, settles the stay', fn: 'applyPaidEffect', file: 'server/src/domains/payments/utils/paymentPollRunner.js' },
    ],
  },
  {
    id: 'ical-import',
    title: 'iCal import with the anti-overbooking guard',
    description: 'Every active iCal source is fetched; an incoming booking that lands on nights GuestFlow already holds (stays, closures) is never dropped: it is imported and flagged in conflict.',
    home: 'api/calendar-ical',
    participants: ['server/src/scheduledTasks.js', 'server/src/domains/calendar/models/propertyIcalModel.js', 'server/src/domains/calendar/utils/safeFeedFetch.js', 'ota', 'server/src/domains/calendar/utils/icalParser.js', 'server/src/domains/reservations/utils/stayHolds.js', 'server/src/domains/calendar/utils/icalBookingEcho.js', 'server/src/domains/reservations/utils/datesTaken.js', 'database'],
    steps: [
      { from: 'server/src/scheduledTasks.js', to: 'server/src/domains/calendar/models/propertyIcalModel.js', text: 'Auto-sync pass over the active sources', fn: 'syncMany' },
      { from: 'server/src/domains/calendar/models/propertyIcalModel.js', to: 'server/src/domains/calendar/utils/safeFeedFetch.js', text: 'Fetches each feed (public hosts only, size cap)', fn: 'fetchPublic' },
      { from: 'server/src/domains/calendar/utils/safeFeedFetch.js', to: 'ota', text: 'GET the .ics feed' },
      { from: 'ota', to: 'server/src/domains/calendar/utils/safeFeedFetch.js', text: 'Events (reserved nights)' },
      { from: 'server/src/domains/calendar/models/propertyIcalModel.js', to: 'server/src/domains/calendar/utils/icalParser.js', text: 'Parses the events: dates, summaries, guest', fn: 'parseIcsEvents' },
      { from: 'server/src/domains/calendar/models/propertyIcalModel.js', to: 'server/src/domains/reservations/utils/stayHolds.js', text: 'Reads the nights GuestFlow already holds (stays from other origins)', fn: 'heldStays' },
      { from: 'server/src/domains/calendar/models/propertyIcalModel.js', to: 'server/src/domains/calendar/utils/icalBookingEcho.js', text: 'Judges each event against the held nights and closures: free, echo or conflict', fn: 'classifyBookingEvent' },
      { from: 'server/src/domains/calendar/models/propertyIcalModel.js', to: 'database', text: 'Creates or updates the stay; flags conflicts, never drops a booking', fn: 'syncSourceAndRecord', file: 'server/src/domains/calendar/models/propertyIcalModel.js' },
      { from: 'server/src/domains/calendar/models/propertyIcalModel.js', to: 'server/src/domains/reservations/utils/datesTaken.js', text: 'Deactivates the payment links of devis and stays the new nights now cover', fn: 'withdrawForStay' },
    ],
  },
  {
    id: 'self-update',
    title: 'Self-update from a GitHub release',
    description: 'GuestFlow polls GitHub hourly and offers a version; on the operator\'s click it downloads, verifies the signed checksums, stages the release and restarts through a detached helper. It never installs by itself.',
    home: 'api/settings-system',
    participants: ['operator', 'management', 'server/src/domains/settings/controllers/systemController.js', 'server/src/domains/settings/utils/releaseClient.js', 'github', 'server/src/domains/settings/utils/updateStaging.js', 'server/src/domains/settings/utils/releaseSignature.js', 'server/src/domains/settings/utils/updateHelper.js'],
    steps: [
      { from: 'operator', to: 'management', text: 'Clicks « Installer » in Réglages → Système et mises à jour' },
      { from: 'management', to: 'server/src/domains/settings/controllers/systemController.js', text: 'POST /api/system/update/start', fn: 'startUpdate' },
      { from: 'server/src/domains/settings/controllers/systemController.js', to: 'server/src/domains/settings/utils/releaseClient.js', text: 'Reads the release feed and assets', fn: 'fetchReleaseFeed' },
      { from: 'server/src/domains/settings/utils/releaseClient.js', to: 'github', text: 'GET releases' },
      { from: 'server/src/domains/settings/controllers/systemController.js', to: 'server/src/domains/settings/utils/updateStaging.js', text: 'Stages the release: downloads the archive, checks the hash, extracts, installs dependencies', fn: 'stageRelease' },
      { from: 'server/src/domains/settings/utils/updateStaging.js', to: 'github', text: 'GET archive, SHA256SUMS and signature' },
      { from: 'server/src/domains/settings/utils/updateStaging.js', to: 'server/src/domains/settings/utils/releaseSignature.js', text: 'Refuses unsigned or altered sums', fn: 'assertSumsSigned' },
      { from: 'server/src/domains/settings/controllers/systemController.js', to: 'server/src/domains/settings/utils/updateHelper.js', text: 'Spawns the detached helper that swaps and restarts', fn: 'spawnHelper' },
    ],
  },
];
