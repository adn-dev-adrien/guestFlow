-- GuestFlow database schema — generated baseline (specs/tech/migrations-baseline.md).
-- Single source of truth for a FRESH database. Reproduces the production schema exactly
-- (verified: a fresh DB built from this file is PRAGMA-identical to prod). Legacy ALTER
-- migrations were removed once prod reached this schema. Keep CREATE … IF NOT EXISTS so an
-- existing prod DB is never re-created. To change the schema: edit here + add a guarded
-- migration in database.js if existing rows must be altered.

CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    googleCalendarId TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  , companyName TEXT DEFAULT '', companyAddress TEXT DEFAULT '', companySiret TEXT DEFAULT '', companyTva TEXT DEFAULT '', companyIban TEXT DEFAULT '', companyBic TEXT DEFAULT '', companyBankName TEXT DEFAULT '', quoteFooterText TEXT DEFAULT '', quoteValidityDays INTEGER DEFAULT 30, companyLogoPath TEXT DEFAULT '', companyEmail TEXT DEFAULT '', companyPhone TEXT DEFAULT '', smtpHost TEXT DEFAULT '', smtpSecure INTEGER NOT NULL DEFAULT 0, smtpUsername TEXT DEFAULT '', smtpPasswordEncrypted TEXT DEFAULT '', smtpFromEmail TEXT DEFAULT '', smtpFromName TEXT DEFAULT '', publicUrl TEXT DEFAULT '', laundryWeekday INTEGER NOT NULL DEFAULT 2, bedLinenStockSingle INTEGER NOT NULL DEFAULT 0, bedLinenStockDouble INTEGER NOT NULL DEFAULT 0, bedLinenStockBaby   INTEGER NOT NULL DEFAULT 0, towelStockLarge     INTEGER NOT NULL DEFAULT 0, towelStockMedium    INTEGER NOT NULL DEFAULT 0, towelStockSmall     INTEGER NOT NULL DEFAULT 0, vatRate REAL NOT NULL DEFAULT 10, defaultCommissionAccountNumber TEXT NOT NULL DEFAULT '622600', vatRateCommission REAL NOT NULL DEFAULT 20, quoteFooterTextEn TEXT DEFAULT '', notificationsEnabled INTEGER NOT NULL DEFAULT 1, notificationRecipientEmail TEXT DEFAULT '', qontoAccessTokenEncrypted  TEXT DEFAULT '', qontoRefreshTokenEncrypted TEXT DEFAULT '', qontoTokenExpiresAt        TEXT DEFAULT '', qontoConnectionId          TEXT DEFAULT '', qontoConnectionStatus      TEXT DEFAULT 'not_connected', qontoConnectedAt           TEXT DEFAULT '', qontoEnvironment TEXT DEFAULT '', qontoClientId TEXT DEFAULT '', qontoClientSecretEncrypted TEXT DEFAULT '', qontoStagingTokenEncrypted TEXT DEFAULT '', qontoWebhookSecretEncrypted TEXT DEFAULT '', publicSiteOrigin TEXT DEFAULT '', qontoLastCheckAt TEXT DEFAULT '', qontoLastSuccessAt TEXT DEFAULT '', qontoLastErrorAt TEXT DEFAULT '', qontoLastErrorCode TEXT DEFAULT '', qontoLastErrorMessage TEXT DEFAULT '', qontoLastErrorOrigin TEXT DEFAULT '', qontoWebhookSubscriptionId TEXT DEFAULT '', qontoWebhookCallbackUrl TEXT DEFAULT '', portalCode TEXT DEFAULT '', notifyIcalReservationEnabled INTEGER NOT NULL DEFAULT 1, towelStockBathMat INTEGER NOT NULL DEFAULT 0, meteoFranceApiKeyEncrypted TEXT DEFAULT '', googleOAuthRefreshTokenEncrypted TEXT DEFAULT '', googleOAuthConnectedEmail TEXT DEFAULT '', googleOAuthConnectedAt TEXT DEFAULT '', googleCalendarSummary TEXT DEFAULT '', googleLastSyncAt TEXT DEFAULT '', googleLastSyncOk INTEGER DEFAULT NULL, googleLastSyncDetail TEXT DEFAULT '', cancellationCompensationAccount TEXT NOT NULL DEFAULT '75880000', vatRateCancellationCompensation REAL NOT NULL DEFAULT 0, neatEnvironment TEXT NOT NULL DEFAULT 'staging', neatClientId TEXT DEFAULT '', neatClientSecretEncrypted TEXT DEFAULT '', neatSalesChannelId TEXT DEFAULT '', neatSalesChannelLabel TEXT DEFAULT '', neatContractId TEXT DEFAULT '', neatContractLabel TEXT DEFAULT '', neatPaymentMethodId TEXT DEFAULT '', neatPaymentMethodKind TEXT DEFAULT '', neatPaymentMethodLabel TEXT DEFAULT '', neatFieldMappingJson TEXT DEFAULT '', neatContractFieldsJson TEXT DEFAULT '', neatMarginPercent REAL DEFAULT NULL);

CREATE TABLE IF NOT EXISTS calendar_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    UNIQUE(propertyId, date)
  );

CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lastName TEXT NOT NULL,
    firstName TEXT NOT NULL,
    streetNumber TEXT DEFAULT '',
    street TEXT DEFAULT '',
    postalCode TEXT DEFAULT '',
    city TEXT DEFAULT '',
    address TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    email TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  );

CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'other',
    name TEXT NOT NULL,
    filePath TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS email_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    templateId INTEGER,
    reservationId INTEGER NOT NULL,
    sentAt TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL,
    errorMessage TEXT DEFAULT '',
    renderedSubject TEXT NOT NULL,
    renderedBody TEXT NOT NULL,
    recipientEmail TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT 'smtp', occurrenceKey TEXT NOT NULL DEFAULT '',
    CHECK (status IN ('sent', 'failed', 'acknowledged-skip'))
  );

CREATE TABLE IF NOT EXISTS email_manual_queue (
    templateId    INTEGER NOT NULL,
    reservationId INTEGER NOT NULL,
    createdAt     TEXT NOT NULL DEFAULT (datetime('now')),
    occurrenceKey TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (templateId, reservationId, occurrenceKey),
    FOREIGN KEY (templateId)    REFERENCES email_templates(id) ON DELETE CASCADE,
    FOREIGN KEY (reservationId) REFERENCES reservations(id)    ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stableKey TEXT UNIQUE,
    name TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    dayOffset INTEGER NOT NULL,
    sendMode TEXT NOT NULL DEFAULT 'manual',
    enabled INTEGER NOT NULL DEFAULT 1,
    anchor TEXT NOT NULL DEFAULT 'start',
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    CHECK (sendMode IN ('auto', 'manual'))
  );

CREATE TABLE IF NOT EXISTS establishment_closures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER,
    label TEXT NOT NULL DEFAULT 'Fermeture établissement',
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS ical_cancellation_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    sourceId INTEGER NOT NULL,
    eventUid TEXT NOT NULL,
    detectedAt TEXT NOT NULL DEFAULT (datetime('now')),
    acknowledgedAt TEXT,
    outcome TEXT
  );

-- specs/payments/cancellation-compensation.md §5 — what a platform owes (or has paid) for a cancelled stay.
-- Standalone on purpose: approving the cancellation deletes the reservation, so the row holds a
-- frozen snapshot instead of foreign keys.
CREATE TABLE IF NOT EXISTS cancellation_compensations (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    cancellationAlertId INTEGER UNIQUE,
    reservationId       INTEGER,
    propertyId          INTEGER,
    propertyName        TEXT    NOT NULL DEFAULT '',
    platform            TEXT    NOT NULL DEFAULT '',
    clientFirstName     TEXT    NOT NULL DEFAULT '',
    clientLastName      TEXT    NOT NULL DEFAULT '',
    startDate           TEXT,
    endDate             TEXT,
    cancelledStayAmount REAL,
    expectedAmount      REAL    NOT NULL DEFAULT 0,
    expectedDate        TEXT,
    receivedAmount      REAL,
    receivedDate        TEXT,
    status              TEXT    NOT NULL DEFAULT 'pending',
    origin              TEXT    NOT NULL DEFAULT 'platform',
    notes               TEXT    NOT NULL DEFAULT '',
    createdAt           TEXT    NOT NULL DEFAULT (datetime('now')),
    updatedAt           TEXT    NOT NULL DEFAULT (datetime('now'))
  );

CREATE TABLE IF NOT EXISTS dates_taken_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL UNIQUE,
    takenByReservationId INTEGER,
    emailLogId INTEGER,
    noticeStatus TEXT NOT NULL CHECK (noticeStatus IN ('sending', 'sent', 'not-sent')),
    noticeReason TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    acknowledgedAt TEXT
  );

CREATE TABLE IF NOT EXISTS ical_date_drift_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    previousStartDate TEXT NOT NULL,
    previousEndDate TEXT NOT NULL,
    newStartDate TEXT NOT NULL,
    newEndDate TEXT NOT NULL,
    detectedAt TEXT NOT NULL DEFAULT (datetime('now')),
    acknowledgedAt TEXT,
    outcome TEXT,
    amountsUpdatedAt TEXT
  );

CREATE TABLE IF NOT EXISTS ical_import_events (
    sourceId INTEGER NOT NULL,
    eventUid TEXT NOT NULL,
    reservationId INTEGER NOT NULL,
    eventHash TEXT NOT NULL,
    lastSeenAt TEXT DEFAULT (datetime('now')), startDate TEXT NOT NULL DEFAULT '', endDate TEXT NOT NULL DEFAULT '', summaryNormalized TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (sourceId, eventUid),
    FOREIGN KEY (sourceId) REFERENCES ical_sources(id) ON DELETE CASCADE,
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS ical_export_ranges (
    propertyId INTEGER NOT NULL,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    sourceIcalSourceId INTEGER,
    PRIMARY KEY (propertyId, startDate, endDate)
  );

CREATE TABLE IF NOT EXISTS ical_export_tombstones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    removedAt TEXT NOT NULL DEFAULT (datetime('now')),
    sourceIcalSourceId INTEGER
  );

CREATE INDEX IF NOT EXISTS idx_ical_export_tombstones_property ON ical_export_tombstones(propertyId, removedAt);

CREATE TABLE IF NOT EXISTS ical_superseded_events (
    sourceId INTEGER NOT NULL,
    eventUid TEXT NOT NULL,
    reservationId INTEGER NOT NULL,
    supersededBySourceId INTEGER NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (sourceId, eventUid)
  );

CREATE TABLE IF NOT EXISTS ical_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    platformKey TEXT NOT NULL,
    platformLabel TEXT NOT NULL,
    platformColor TEXT NOT NULL DEFAULT '#757575',
    isActive INTEGER NOT NULL DEFAULT 1,
    lastSyncAt TEXT,
    lastSyncStatus TEXT,
    lastSyncMessage TEXT,
    lastImportedCount INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')), collectsTouristTax INTEGER NOT NULL DEFAULT 1,
    disabled INTEGER NOT NULL DEFAULT 0,
    lastSyncCounts TEXT,
    touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS ical_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL UNIQUE,
    token TEXT NOT NULL UNIQUE,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS linen_priced_items (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    label     TEXT NOT NULL,
    price     REAL NOT NULL DEFAULT 0,
    category  TEXT NOT NULL DEFAULT 'bed',
    sortOrder INTEGER NOT NULL DEFAULT 0
  );

CREATE TABLE IF NOT EXISTS migrations (
    name TEXT PRIMARY KEY,
    ran_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

CREATE TABLE IF NOT EXISTS options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    priceType TEXT NOT NULL DEFAULT 'per_stay',
    price REAL NOT NULL DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now'))
  , autoOptionType TEXT, autoEnabled INTEGER NOT NULL DEFAULT 0, autoPricingMode TEXT NOT NULL DEFAULT 'fixed', autoFullNightThreshold TEXT, optionProgressiveTiers TEXT NOT NULL DEFAULT '[]', countsAsBedLinen INTEGER NOT NULL DEFAULT 0, countsAsBathroomLinen INTEGER NOT NULL DEFAULT 0, linenIncludesSingle INTEGER NOT NULL DEFAULT 1, linenIncludesDouble INTEGER NOT NULL DEFAULT 1, linenIncludesBaby INTEGER NOT NULL DEFAULT 1, towelLargePerPerson INTEGER NOT NULL DEFAULT 1, towelMediumPerPerson INTEGER NOT NULL DEFAULT 0, towelSmallPerPerson INTEGER NOT NULL DEFAULT 1, breakfastTime TEXT DEFAULT '09:00', archivedAt TEXT, showsPlanningCard INTEGER NOT NULL DEFAULT 0, cardRepeat TEXT NOT NULL DEFAULT 'once', planningCardDate TEXT, planningCardTimes TEXT, scopeMigratedV2 INTEGER NOT NULL DEFAULT 0, countsAsBathMat INTEGER NOT NULL DEFAULT 0, displayToClient INTEGER NOT NULL DEFAULT 1, breakfastNotifyLeadMinutes INTEGER NOT NULL DEFAULT 30, category TEXT NOT NULL DEFAULT '', seedKey TEXT NOT NULL DEFAULT '', alwaysVisible INTEGER NOT NULL DEFAULT 0, isCancellationInsurance INTEGER NOT NULL DEFAULT 0, countsAsBathrobe INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS payment_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    type TEXT NOT NULL,
    providerLinkId TEXT,
    url TEXT NOT NULL DEFAULT '',
    amountCents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'EUR',
    status TEXT NOT NULL DEFAULT 'open',
    providerPaymentId TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    paidAt TEXT,
    expiresAt TEXT,
    lastPolledAt TEXT,
    provider TEXT NOT NULL DEFAULT 'qonto',
    remoteCancelPendingAt TEXT,
    cancelReason TEXT,
    installmentId INTEGER,
    lastLookAt TEXT,
    deactivationAlertedAt TEXT,
    takenByReservationId INTEGER,
    unpaidReadAt TEXT,
    noticeJudgedAt TEXT,
    withdrawnAt TEXT,
    noticeClosedReason TEXT,
    basketJson TEXT,
    CHECK (type IN ('deposit', 'balance', 'full', 'complement', 'installment')),
    CHECK (status IN ('open', 'paid', 'expired', 'cancelled'))
  );

CREATE TABLE IF NOT EXISTS platforms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    commissionAccountNumber TEXT,
    hasVatOnCommission INTEGER NOT NULL DEFAULT 0
  , commissionPercent REAL NOT NULL DEFAULT 0, color TEXT,
    collectsTouristTax INTEGER NOT NULL DEFAULT 1,
    touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1, platformTakesDeposit INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS pricing_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    label TEXT DEFAULT 'Standard',
    pricePerNight REAL NOT NULL DEFAULT 100,
    pricingMode TEXT NOT NULL DEFAULT 'fixed',
    progressiveTiers TEXT NOT NULL DEFAULT '[]',
    dateRanges TEXT NOT NULL DEFAULT '[]',
    color TEXT NOT NULL DEFAULT '#1976d2',
    startDate TEXT,
    endDate TEXT,
    minNights INTEGER DEFAULT 1,
    seasonKey TEXT DEFAULT NULL, seasonRank INTEGER DEFAULT NULL, netTargetPerNight REAL DEFAULT NULL,
    extraGuestPrice REAL DEFAULT NULL, extraGuestNetTarget REAL DEFAULT NULL, maxNights INTEGER DEFAULT NULL,
    changeoverArrival INTEGER DEFAULT NULL, changeoverDeparture INTEGER DEFAULT NULL,
    extraGuestTiers TEXT DEFAULT NULL,
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS properties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sortOrder INTEGER NOT NULL DEFAULT 0,
    photo TEXT DEFAULT '',
    maxGuests INTEGER DEFAULT 2,
    maxBabies INTEGER DEFAULT 0,
    singleBeds INTEGER DEFAULT 0,
    doubleBeds INTEGER DEFAULT 0,
    depositPercent REAL DEFAULT 30,
    depositDueDays INTEGER NOT NULL DEFAULT 7,
    balanceDaysBefore INTEGER DEFAULT 30,
    cancelAfterBalanceDueDays INTEGER NOT NULL DEFAULT 7,
    defaultCheckIn TEXT DEFAULT '15:00',
    defaultCheckOut TEXT DEFAULT '10:00',
    latestCheckIn TEXT DEFAULT '17:00',
    cleaningHours REAL DEFAULT 3,
    defaultCautionAmount REAL DEFAULT 500,
    touristTaxPerDayPerPerson REAL DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  , touristTaxMode TEXT DEFAULT 'per_day_per_person', touristTaxPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0, nameArticle TEXT DEFAULT 'au', depositEnabled INTEGER NOT NULL DEFAULT 0, tariffRecipeId TEXT DEFAULT '', tariffRecipeVersion TEXT DEFAULT '', extraGuestPriceUnit TEXT DEFAULT 'per_stay', welcomePackCost REAL DEFAULT 0, platformCleaningFees TEXT DEFAULT '[]');

CREATE TABLE IF NOT EXISTS property_option_defaults (
    propertyId INTEGER NOT NULL,
    optionId   INTEGER NOT NULL,
    offered    INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (propertyId, optionId),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (optionId)   REFERENCES options(id)    ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS property_option_prices (
    propertyId INTEGER NOT NULL,
    optionId INTEGER NOT NULL,
    price REAL NOT NULL DEFAULT 0,
    freeUnits REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (propertyId, optionId),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (optionId) REFERENCES options(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS property_option_bath_mats (
    propertyId INTEGER NOT NULL,
    optionId   INTEGER NOT NULL,
    quantity   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (propertyId, optionId),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (optionId)   REFERENCES options(id)    ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS property_options (
    propertyId INTEGER NOT NULL,
    optionId INTEGER NOT NULL,
    PRIMARY KEY (propertyId, optionId),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (optionId) REFERENCES options(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS property_resource_prices (
    propertyId INTEGER NOT NULL,
    resourceId INTEGER NOT NULL,
    price REAL,
    freeMinutes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (propertyId, resourceId),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (resourceId) REFERENCES resources(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS repair_amounts (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    repairKey TEXT,
    label     TEXT NOT NULL,
    price     REAL NOT NULL DEFAULT 0,
    sortOrder INTEGER NOT NULL DEFAULT 0
  );

CREATE TABLE IF NOT EXISTS reservation_custom_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    offered INTEGER NOT NULL DEFAULT 0,
    sortOrder INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')), inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL DEFAULT NULL, soldeContribTtc REAL DEFAULT NULL, sasArrivalOrigin INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS reservation_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    eventType TEXT NOT NULL DEFAULT 'update',
    changedFields TEXT NOT NULL DEFAULT '[]',
    createdAt TEXT DEFAULT (datetime('now'))
  );

CREATE TABLE IF NOT EXISTS reservation_nights (
    reservationId INTEGER NOT NULL,
    date TEXT NOT NULL,
    seasonLabel TEXT DEFAULT 'Standard',
    pricingMode TEXT DEFAULT 'fixed',
    price REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (reservationId, date),
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE
  );

-- The three line tables (reservation_options, reservation_resources, reservation_custom_options) carry more than is declared
-- here: `utils/pricingLinesMigration.js` adds a stable `lineId` (rule 79) and the sale columns of rule 74 at boot
-- (specs/pricing/pricing-components.md). The primary key declared below is the shape of a fresh baseline only: at boot
-- `migrations/pricingSalesMigration.js` rebuilds the two catalogue line tables WITHOUT it (rule 85, `lineId` is the key, the article an index) and
-- raises the schema floor (self-update rule 57).
CREATE TABLE IF NOT EXISTS reservation_options (
    reservationId INTEGER NOT NULL,
    optionId INTEGER NOT NULL,
    quantity REAL DEFAULT 1,
    unitPrice REAL NOT NULL DEFAULT 0,
    billedUnits REAL NOT NULL DEFAULT 0,
    priceType TEXT NOT NULL DEFAULT 'per_stay',
    totalPrice REAL DEFAULT 0, offered INTEGER NOT NULL DEFAULT 0, inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL DEFAULT NULL, soldeContribTtc REAL DEFAULT NULL, cardOccurrences TEXT, cardPersons REAL,
    PRIMARY KEY (reservationId, optionId),
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE,
    FOREIGN KEY (optionId) REFERENCES options(id) ON DELETE CASCADE
  );

-- Remboursements (specs/payments/reservation-refunds.md §5). An « avoir »: money returned to the guest AFTER
-- the sale, at its own date, WITHOUT touching the sale (finalPrice, échéances, paid flags stay
-- verbatim). One header + N lines; `vatRate` is stored per line at creation so a later settings
-- change never re-prices an avoir already sent to the accountant; a VAT regime switch re-rates the lines
-- with the stay's period (vat-optional-mode rule 16, pricing-components rule 77).
CREATE TABLE IF NOT EXISTS reservation_refunds (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    refundDate    TEXT NOT NULL,                    -- YYYY-MM-DD, real money-out date
    method        TEXT NOT NULL DEFAULT 'transfer', -- 'transfer' | 'cash' | 'internal'
    totalTtc      REAL NOT NULL DEFAULT 0,          -- server-computed sum of the lines
    reason        TEXT DEFAULT '',
    createdAt     TEXT DEFAULT (datetime('now')),
    afterCancellation INTEGER,                      -- 1 recorded on a stay already cancelled, 0 before, NULL older rows
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS reservation_refund_lines (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    refundId  INTEGER NOT NULL,
    lineKey   TEXT,                                 -- 'accommodation' | 'opt:<id>' | 'res:<id>' | 'custom:<label>' | 'touristTax' | NULL (free line)
    label     TEXT NOT NULL,
    bucket    TEXT NOT NULL,                        -- 'accommodation' | 'options' | 'resources' | 'touristTax'
    quantity  REAL,
    unitPrice REAL,
    amountTtc REAL NOT NULL,
    vatRate   REAL NOT NULL DEFAULT 0,
    FOREIGN KEY (refundId) REFERENCES reservation_refunds(id) ON DELETE CASCADE
  );

-- specs/accounting/accounting-books-the-money-collected.md rule 19 (owner decision D-L2-12): a tourist tax collected that fell with no later collection is
-- settled the day of the change by a zero-money entry (debit 46710000, credit the stay's revenue). One row per entry, never rewritten: a month already
-- exported never moves. amountCents > 0 settles a fall, < 0 undoes it (the tax rose again, or a refund gave the over-collection back).
CREATE TABLE IF NOT EXISTS tourist_tax_fall_entries (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    entryDate     TEXT NOT NULL,
    amountCents   INTEGER NOT NULL,
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE
  );
CREATE INDEX IF NOT EXISTS idx_tourist_tax_fall_stay ON tourist_tax_fall_entries(reservationId);
CREATE INDEX IF NOT EXISTS idx_tourist_tax_fall_date ON tourist_tax_fall_entries(entryDate);

CREATE INDEX IF NOT EXISTS idx_refunds_reservation ON reservation_refunds(reservationId);
CREATE INDEX IF NOT EXISTS idx_refunds_date ON reservation_refunds(refundDate);

CREATE TABLE IF NOT EXISTS reservation_resources (
    reservationId INTEGER NOT NULL,
    resourceId INTEGER NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    unitPrice REAL NOT NULL DEFAULT 0,
    billedUnits REAL NOT NULL DEFAULT 0,
    priceType TEXT NOT NULL DEFAULT 'per_stay',
    totalPrice REAL NOT NULL DEFAULT 0, offered INTEGER NOT NULL DEFAULT 0, inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL DEFAULT NULL, soldeContribTtc REAL DEFAULT NULL, sessions TEXT,
    PRIMARY KEY (reservationId, resourceId),
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE,
    FOREIGN KEY (resourceId) REFERENCES resources(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    clientId INTEGER NOT NULL,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    adults INTEGER DEFAULT 1,
    children INTEGER DEFAULT 0,
    teens INTEGER DEFAULT 0,
    babies INTEGER DEFAULT 0,
    singleBeds INTEGER,
    doubleBeds INTEGER,
    babyBeds INTEGER,
    checkInTime TEXT DEFAULT '15:00',
    checkOutTime TEXT DEFAULT '10:00',
    platform TEXT DEFAULT 'direct',
    tariffSnapshot TEXT DEFAULT NULL,
    totalPrice REAL NOT NULL DEFAULT 0,
    discountPercent REAL DEFAULT 0,
    finalPrice REAL NOT NULL DEFAULT 0,
    depositAmount REAL DEFAULT 0,
    depositDueDate TEXT,
    depositPaid INTEGER DEFAULT 0,
    balanceAmount REAL DEFAULT 0,
    balanceDueDate TEXT,
    balancePaid INTEGER DEFAULT 0,
    notes TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')), cautionAmount REAL DEFAULT 0, cautionReceived INTEGER DEFAULT 0, cautionReceivedDate TEXT, cautionReturned INTEGER DEFAULT 0, cautionReturnedDate TEXT, sourceType TEXT NOT NULL DEFAULT 'manual', sourcePlatformKey TEXT, sourceIcalSourceId INTEGER, sourceIcalEventUid TEXT, icalSyncLocked INTEGER NOT NULL DEFAULT 0, checkInReady INTEGER DEFAULT 0, checkInDone INTEGER DEFAULT 0, checkOutDone INTEGER DEFAULT 0, blocksPreviousNight INTEGER NOT NULL DEFAULT 0, blocksNextNight INTEGER NOT NULL DEFAULT 0, touristTaxRate REAL DEFAULT 0, touristTaxTotal REAL DEFAULT 0, customPrice REAL, extraGuestSurchargeOffered INTEGER NOT NULL DEFAULT 0, icalOriginalSummary TEXT, depositPaidDate TEXT, balancePaidDate TEXT, complementAmount REAL NOT NULL DEFAULT 0, complementPaid INTEGER NOT NULL DEFAULT 0, complementPaidDate TEXT, clientGrossAmount REAL, platformCommissionAmount REAL, acompteCommissionAmount REAL, platformGrossAmount REAL, platformPayoutAmount REAL, platformTouristTaxAmount REAL, kind TEXT NOT NULL DEFAULT 'reservation', devisNumber TEXT, devisStatus TEXT, validUntil TEXT, convertedReservationId INTEGER, depositDisabled INTEGER NOT NULL DEFAULT 0, touristTaxInComplement INTEGER NOT NULL DEFAULT 0, accommodationAcompteContribTtc REAL DEFAULT NULL, accommodationSoldeContribTtc REAL DEFAULT NULL, touristTaxAcompteContribTtc REAL DEFAULT NULL, touristTaxSoldeContribTtc REAL DEFAULT NULL, pdfLanguage TEXT NOT NULL DEFAULT 'fr', breakfastTime TEXT, requestOrigin TEXT, depositAmountOverride REAL, endOfStayComplementAmount REAL NOT NULL DEFAULT 0, endOfStayComplementPaid INTEGER NOT NULL DEFAULT 0, endOfStayComplementPaidDate TEXT, endOfStayComplementDetail TEXT, arrivalSasDoneAt TEXT, departureSasDoneAt TEXT, breakfastCoffee INTEGER NOT NULL DEFAULT 0, breakfastTea INTEGER NOT NULL DEFAULT 0, breakfastChocolate INTEGER NOT NULL DEFAULT 0, breakfastMilk INTEGER NOT NULL DEFAULT 0, breakfastPastries INTEGER NOT NULL DEFAULT 0, breakfastCereals INTEGER NOT NULL DEFAULT 0, breakfastBread REAL NOT NULL DEFAULT 0, breakfastNotifiedDate TEXT, breakfastNote TEXT, departureHandoverNote TEXT, complementPaidCash INTEGER NOT NULL DEFAULT 0, endOfStayComplementPaidCash INTEGER NOT NULL DEFAULT 0, arrivalNotifiedAt TEXT, departureNotifiedAt TEXT, extinguisherSealOkAtArrival INTEGER, extinguisherSealOkAtDeparture INTEGER, bookingConflictAt TEXT, touristTaxDeclaredAt TEXT, publicToken TEXT, attributionChannel TEXT, attributionLabel TEXT, attribution TEXT, attributionAt TEXT, cancelledAt TEXT, cancellationReason TEXT, cancelledBy INTEGER, paymentAlertSnoozedUntil TEXT, depositPaidCash INTEGER NOT NULL DEFAULT 0, balancePaidCash INTEGER NOT NULL DEFAULT 0, depositPaidAtArrival INTEGER NOT NULL DEFAULT 0, balancePaidAtArrival INTEGER NOT NULL DEFAULT 0, arrivalPaymentGroup TEXT, complementPaidAtArrival INTEGER NOT NULL DEFAULT 0, arrivalPaymentReduction REAL, arrivalPaymentTip REAL, endOfStayComplementPaidAtDeparture INTEGER NOT NULL DEFAULT 0, touristTaxFrozenAt TEXT, touristTaxFrozenBaseHt REAL, touristTaxFrozenOccupants INTEGER, touristTaxFrozenUnitAmount REAL, supersededAt TEXT, supersededByReservationId INTEGER, supersededReason TEXT, complementCollectedTax REAL, complementPaidSplit TEXT, removedLineContribs TEXT, cautionWaived INTEGER NOT NULL DEFAULT 0, earlyArrivalDueTime TEXT, stayDiscountMode TEXT, stayDiscountValue REAL, stayDiscountLabel TEXT, stayDiscountAmount REAL, stayDiscountShares TEXT,
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (clientId) REFERENCES clients(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS reservation_installments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    dueDate TEXT NOT NULL,
    amountCents INTEGER NOT NULL,
    paid INTEGER NOT NULL DEFAULT 0,
    paidDate TEXT,
    paidMethod TEXT,
    requestedAt TEXT,
    dateEdited INTEGER NOT NULL DEFAULT 0,
    amountEdited INTEGER NOT NULL DEFAULT 0,
    addedCents INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    paidSplit TEXT,
    UNIQUE (reservationId, number)
  );

CREATE TABLE IF NOT EXISTS payment_settlements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    targetKind TEXT NOT NULL CHECK (targetKind IN ('bucket','arrivalGroup','midStayNote','installment')),
    targetKey TEXT NOT NULL,
    paidDate TEXT NOT NULL,
    dueCents INTEGER NOT NULL CHECK (dueCents > 0),
    shortfallCents INTEGER NOT NULL DEFAULT 0 CHECK (shortfallCents >= 0),
    shortfallKind TEXT CHECK (shortfallKind IN ('due','waived')),
    parts TEXT NOT NULL DEFAULT '[]',
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT,
    CHECK ((shortfallCents = 0) = (shortfallKind IS NULL))
  );

CREATE TABLE IF NOT EXISTS payment_tenders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    settlementId INTEGER NOT NULL REFERENCES payment_settlements(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('card','cash','cheque','transfer','holidayVoucher','other','prepaid')),
    amountCents INTEGER NOT NULL CHECK (amountCents > 0),
    internal INTEGER NOT NULL DEFAULT 0 CHECK (internal IN (0,1) AND (internal = 0 OR method = 'cash')),
    source TEXT,
    ref TEXT,
    label TEXT
  );

CREATE TABLE IF NOT EXISTS resource_properties (
    resourceId INTEGER NOT NULL,
    propertyId INTEGER NOT NULL,
    PRIMARY KEY (resourceId, propertyId),
    FOREIGN KEY (resourceId) REFERENCES resources(id) ON DELETE CASCADE,
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS resources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    priceType TEXT NOT NULL DEFAULT 'per_stay',
    propertyId INTEGER,
    note TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')), isComplex INTEGER NOT NULL DEFAULT 0, slotDuration INTEGER NOT NULL DEFAULT 60, openTime TEXT NOT NULL DEFAULT '08:00', closeTime TEXT NOT NULL DEFAULT '22:00', closedDays TEXT NOT NULL DEFAULT '[]', openDays TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]', turnoverMinutes INTEGER NOT NULL DEFAULT 0, minimumUsageMinutes INTEGER NOT NULL DEFAULT 0, showsPlanningCard INTEGER NOT NULL DEFAULT 0, hourlyEveningStart TEXT, hourlyEveningRate REAL NOT NULL DEFAULT 0, hourlyExternalDayRate REAL NOT NULL DEFAULT 0, hourlyExternalEveningRate REAL NOT NULL DEFAULT 0, hourlyDegressiveTiers TEXT NOT NULL DEFAULT '[]', hourlyNextDayRate REAL, hourlyNextEveningRate REAL, hourlyExternalNextDayRate REAL, hourlyExternalNextEveningRate REAL, hourlyExternalWeekendDayRate REAL, hourlyExternalWeekendEveningRate REAL, hourlyExternalWeekendNextDayRate REAL, hourlyExternalWeekendNextEveningRate REAL, bookingHorizonMonths INTEGER NOT NULL DEFAULT 3, sessionMaxPeople INTEGER,
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE SET NULL
  );

CREATE TABLE IF NOT EXISTS sessions
  (
    sid TEXT NOT NULL PRIMARY KEY,
    sess JSON NOT NULL,
    expire TEXT NOT NULL
  );

CREATE TABLE IF NOT EXISTS user_push_prefs (
    userId INTEGER PRIMARY KEY,
    newReservation INTEGER NOT NULL DEFAULT 1,
    arrivals INTEGER NOT NULL DEFAULT 1,
    departures INTEGER NOT NULL DEFAULT 1,
    breakfast INTEGER NOT NULL DEFAULT 1,
    neat INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS user_roles (
    userId INTEGER NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY (userId, role),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS terms_draft (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    activity TEXT NOT NULL UNIQUE DEFAULT 'lodging',
    markdownFr TEXT NOT NULL DEFAULT '',
    markdownEn TEXT NOT NULL DEFAULT '',
    updatedAt TEXT
  );

CREATE TABLE IF NOT EXISTS terms_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    activity TEXT NOT NULL DEFAULT 'lodging',
    version INTEGER NOT NULL,
    markdownFr TEXT NOT NULL,
    markdownEn TEXT NOT NULL,
    htmlFr TEXT NOT NULL,
    htmlEn TEXT NOT NULL,
    variablesJson TEXT NOT NULL,
    contentHash TEXT NOT NULL,
    publishedAt TEXT NOT NULL,
    publishedBy INTEGER REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE (activity, version)
  );

CREATE TABLE IF NOT EXISTS terms_acceptances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER,
    termsVersionId INTEGER NOT NULL,
    acceptedAt TEXT NOT NULL,
    ip TEXT,
    userAgent TEXT,
    pluginVersion TEXT,
    activity TEXT NOT NULL DEFAULT 'lodging',
    subjectType TEXT NOT NULL DEFAULT 'reservation',
    subjectRef TEXT,
    channel TEXT NOT NULL DEFAULT 'site',
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE,
    FOREIGN KEY (termsVersionId) REFERENCES terms_versions(id)
  );

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    passwordHash TEXT NOT NULL,
    mustChangePassword INTEGER NOT NULL DEFAULT 0,
    isActive INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  , firstName TEXT NOT NULL DEFAULT '', lastName TEXT NOT NULL DEFAULT '', companyName TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', lastLoginAt TEXT, emailChangedAt TEXT);

CREATE INDEX IF NOT EXISTS idx_calendar_notes_propertyId_date ON calendar_notes(propertyId, date);

CREATE INDEX IF NOT EXISTS idx_documents_propertyId ON documents(propertyId);

CREATE INDEX IF NOT EXISTS idx_email_log_reservation ON email_log(reservationId);

CREATE INDEX IF NOT EXISTS idx_email_log_status_sent ON email_log(status, sentAt DESC);

CREATE INDEX IF NOT EXISTS idx_email_log_template_res ON email_log(templateId, reservationId);

CREATE INDEX IF NOT EXISTS idx_email_templates_enabled_offset
    ON email_templates(enabled, dayOffset);

CREATE INDEX IF NOT EXISTS idx_establishment_closures_propertyId_dates ON establishment_closures(propertyId, startDate, endDate);

CREATE INDEX IF NOT EXISTS idx_ical_cancel_unack
    ON ical_cancellation_alerts(acknowledgedAt)
    WHERE acknowledgedAt IS NULL;

CREATE INDEX IF NOT EXISTS idx_ical_cancel_unack_event
    ON ical_cancellation_alerts(sourceId, eventUid)
    WHERE acknowledgedAt IS NULL;

CREATE INDEX IF NOT EXISTS idx_ical_cancel_unack_reservation
    ON ical_cancellation_alerts(reservationId)
    WHERE acknowledgedAt IS NULL;

CREATE INDEX IF NOT EXISTS idx_cancellation_comp_status
    ON cancellation_compensations(status);

CREATE INDEX IF NOT EXISTS idx_cancellation_comp_received
    ON cancellation_compensations(receivedDate);

CREATE INDEX IF NOT EXISTS idx_reservations_cancelled
    ON reservations(cancelledAt);

CREATE INDEX IF NOT EXISTS idx_ical_drift_unack
    ON ical_date_drift_alerts(acknowledgedAt)
    WHERE acknowledgedAt IS NULL;

CREATE INDEX IF NOT EXISTS idx_ical_drift_unack_reservation
    ON ical_date_drift_alerts(reservationId)
    WHERE acknowledgedAt IS NULL;

CREATE INDEX IF NOT EXISTS idx_ical_import_events_fallback
    ON ical_import_events (sourceId, startDate, endDate, summaryNormalized);

CREATE INDEX IF NOT EXISTS idx_ical_import_events_reservationId ON ical_import_events(reservationId);

CREATE INDEX IF NOT EXISTS idx_ical_sources_propertyId ON ical_sources(propertyId);

CREATE INDEX IF NOT EXISTS idx_ical_tokens_propertyId ON ical_tokens(propertyId);

CREATE INDEX IF NOT EXISTS idx_payment_links_reservation ON payment_links(reservationId);

CREATE INDEX IF NOT EXISTS idx_payment_links_status ON payment_links(status);

CREATE INDEX IF NOT EXISTS idx_payment_links_provider ON payment_links(provider, providerLinkId);

CREATE INDEX IF NOT EXISTS idx_pricing_rules_propertyId ON pricing_rules(propertyId);

CREATE INDEX IF NOT EXISTS idx_property_option_prices_option ON property_option_prices(optionId);

CREATE INDEX IF NOT EXISTS idx_property_options_optionId ON property_options(optionId);

CREATE INDEX IF NOT EXISTS idx_property_options_propertyId ON property_options(propertyId);

CREATE INDEX IF NOT EXISTS idx_property_resource_prices_resource ON property_resource_prices(resourceId);

CREATE INDEX IF NOT EXISTS idx_reservation_custom_options_reservationId ON reservation_custom_options(reservationId);

CREATE INDEX IF NOT EXISTS idx_reservation_history_reservationId ON reservation_history(reservationId);

CREATE INDEX IF NOT EXISTS idx_reservation_nights_reservationId ON reservation_nights(reservationId);

CREATE INDEX IF NOT EXISTS idx_reservation_options_optionId ON reservation_options(optionId);

CREATE INDEX IF NOT EXISTS idx_reservation_options_reservationId ON reservation_options(reservationId);

CREATE INDEX IF NOT EXISTS idx_reservation_resources_reservationId ON reservation_resources(reservationId);

CREATE INDEX IF NOT EXISTS idx_reservation_resources_resourceId ON reservation_resources(resourceId);

CREATE INDEX IF NOT EXISTS idx_reservations_clientId ON reservations(clientId);

CREATE INDEX IF NOT EXISTS idx_reservations_ical_source ON reservations(sourceIcalSourceId, sourceIcalEventUid);
CREATE INDEX IF NOT EXISTS idx_reservations_attribution_channel ON reservations(attributionChannel);

CREATE INDEX IF NOT EXISTS idx_reservations_kind ON reservations(kind);

CREATE INDEX IF NOT EXISTS idx_reservations_propertyId ON reservations(propertyId);

CREATE INDEX IF NOT EXISTS idx_reservations_startDate ON reservations(startDate);



CREATE INDEX IF NOT EXISTS idx_terms_acceptances_reservation ON terms_acceptances (reservationId);




CREATE INDEX IF NOT EXISTS idx_resource_properties_resourceId ON resource_properties(resourceId);



CREATE UNIQUE INDEX IF NOT EXISTS uniq_ical_sources_property_platform ON ical_sources(propertyId, platformKey);


CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_email ON users(email);

CREATE UNIQUE INDEX IF NOT EXISTS ux_reservations_devisNumber ON reservations(devisNumber) WHERE devisNumber IS NOT NULL;

-- Translation catalogue (specs/site/translation-catalogue.md §5). Two tables rather than a column per
-- language, so adding a third language is data and never a migration. The English that used to live
-- in `options.titleEn` / `resources.nameEn` moved here; those columns are gone.
CREATE TABLE IF NOT EXISTS translation_entries (
    entryKey   TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,
    sourceId   INTEGER,
    sourceText TEXT NOT NULL,
    seenAt     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS translation_values (
    entryKey     TEXT NOT NULL,
    lang         TEXT NOT NULL,
    text         TEXT NOT NULL,
    sourceAtTime TEXT NOT NULL,
    PRIMARY KEY (entryKey, lang),
    FOREIGN KEY (entryKey) REFERENCES translation_entries(entryKey) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_translation_values_lang ON translation_values(lang);

-- The tourist tax as stored when the arrival complement was collected (specs/reservations/reservation-save-keeps-pricing.md
-- rule 4): stamped in the very statement that flips complementPaid, whatever the payment path.
CREATE TRIGGER IF NOT EXISTS reservations_stamp_complement_collected_tax
AFTER UPDATE OF complementPaid ON reservations
WHEN NEW.complementPaid = 1 AND COALESCE(OLD.complementPaid, 0) = 0
BEGIN UPDATE reservations SET complementCollectedTax = NEW.touristTaxTotal WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_stamp_complement_collected_tax_insert
AFTER INSERT ON reservations
WHEN NEW.complementPaid = 1 AND NEW.complementCollectedTax IS NULL
BEGIN UPDATE reservations SET complementCollectedTax = NEW.touristTaxTotal WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_clear_complement_collected_tax
AFTER UPDATE OF complementPaid ON reservations
WHEN COALESCE(NEW.complementPaid, 0) = 0 AND OLD.complementPaid = 1
BEGIN UPDATE reservations SET complementCollectedTax = NULL WHERE id = NEW.id; END;

-- The split of the arrival complement's entry, frozen when it is collected (specs/accounting/accounting-books-the-money-collected.md
-- rule 16). Written by utils/complementPaidSplit at the flip, gone with it whatever the path that un-ticks it.
CREATE TRIGGER IF NOT EXISTS reservations_clear_complement_paid_split
AFTER UPDATE OF complementPaid ON reservations
WHEN COALESCE(NEW.complementPaid, 0) = 0 AND OLD.complementPaid = 1
BEGIN UPDATE reservations SET complementPaidSplit = NULL WHERE id = NEW.id; END;
