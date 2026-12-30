-- GuestFlow database schema: the FULL schema of the code that ships it (specs/tech/migrations-baseline.md).
-- A fresh database is born from this file alone; the boot migrations of `server/src/migrations/` only bring an
-- existing database up to date with the releases it has not installed yet, and are pruned once the only instance
-- (production) has run them. Every statement is CREATE ... IF NOT EXISTS, so replaying the file on an existing
-- database changes nothing. The tables of the plugin host (`plugins`, `plugin_settings`, `plugin_provisioning*`)
-- and of each plugin are created by the host and the plugins' own migrations, not here. To change the schema: edit here, and add a guarded boot migration for the existing rows.

CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  , companyName TEXT DEFAULT '', companyAddress TEXT DEFAULT '', companySiret TEXT DEFAULT '', companyTva TEXT DEFAULT '', companyIban TEXT DEFAULT '', companyBic TEXT DEFAULT '', companyBankName TEXT DEFAULT '', quoteFooterText TEXT DEFAULT '', quoteValidityDays INTEGER DEFAULT 30, companyLogoPath TEXT DEFAULT '', companyEmail TEXT DEFAULT '', companyPhone TEXT DEFAULT '', smtpHost TEXT DEFAULT '', smtpSecure INTEGER NOT NULL DEFAULT 0, smtpUsername TEXT DEFAULT '', smtpPasswordEncrypted TEXT DEFAULT '', smtpFromEmail TEXT DEFAULT '', smtpFromName TEXT DEFAULT '', publicUrl TEXT DEFAULT '', vatRate REAL NOT NULL DEFAULT 10, quoteFooterTextEn TEXT DEFAULT '', notificationsEnabled INTEGER NOT NULL DEFAULT 1, notificationRecipientEmail TEXT DEFAULT '', publicSiteOrigin TEXT DEFAULT '', portalCode TEXT DEFAULT '', notifyIcalReservationEnabled INTEGER NOT NULL DEFAULT 1, companyPosition TEXT NOT NULL DEFAULT '', guestContactsJson TEXT NOT NULL DEFAULT '[]', arrivalName TEXT NOT NULL DEFAULT '', arrivalGooglePlaceId TEXT NOT NULL DEFAULT '', fiscalYearEndMonth INTEGER NOT NULL DEFAULT 12, bookingHorizonMonths INTEGER NOT NULL DEFAULT 12, revenueGoals TEXT, vatFranchiseThreshold REAL, vatFranchiseThresholdSetAt TEXT, directDepositEnabled INTEGER NOT NULL DEFAULT 0, quoteInstallmentsEnabled INTEGER NOT NULL DEFAULT 0, companyLogoDarkPath TEXT, emailColorPage TEXT, emailColorAccent TEXT, emailColorLink TEXT, guestSequenceStartDate TEXT, googleReviewUrl TEXT DEFAULT '', instagramUrl TEXT DEFAULT '', socialLinks TEXT NOT NULL DEFAULT '[]', bookedConfirmationOrder TEXT NOT NULL DEFAULT '[]', onboardingPropertyId INTEGER, onboardingCompletedAt TEXT, vapidSubject TEXT NOT NULL DEFAULT '');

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
  , emailLanguage TEXT NOT NULL DEFAULT 'fr', postStayEmailsDisabled INTEGER NOT NULL DEFAULT 0, marketingUnsubscribedAt TEXT, emailPreferencesToken TEXT, isPassage INTEGER NOT NULL DEFAULT 0, qontoClientId TEXT);

CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'other',
    name TEXT NOT NULL,
    filePath TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS "email_log" (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    templateId INTEGER,
    reservationId INTEGER,
    sentAt TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL,
    errorMessage TEXT DEFAULT '',
    renderedSubject TEXT NOT NULL,
    renderedBody TEXT NOT NULL,
    recipientEmail TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT 'smtp', occurrenceKey TEXT NOT NULL DEFAULT '', saleRef TEXT, kind TEXT, label TEXT, mailKey TEXT, ownerPluginId TEXT, clientLabel TEXT, placeLabel TEXT, ficheUrl TEXT,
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
    updatedAt TEXT DEFAULT (datetime('now')), subjectEn TEXT, bodyEn TEXT,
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

-- specs/pricing/hourly-absences.md — the operator is away: no bath session, no delivery, no night closed. Wall clock of Europe/Paris, `YYYY-MM-DDTHH:MM`.
CREATE TABLE IF NOT EXISTS operator_absences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL DEFAULT 'Absence',
    startAt TEXT NOT NULL,
    endAt TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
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
  , refundId INTEGER);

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
    touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1, emptyFeedStreak INTEGER NOT NULL DEFAULT 0, feedMarksStaysClosed INTEGER,
    listingId INTEGER REFERENCES ical_listings(id) ON DELETE CASCADE,
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS ical_listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    leadPropertyId INTEGER NOT NULL,
    icalToken TEXT NOT NULL UNIQUE,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    reportedPrices TEXT,
    FOREIGN KEY (leadPropertyId) REFERENCES properties(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS ical_listing_properties (
    listingId INTEGER NOT NULL,
    propertyId INTEGER NOT NULL,
    PRIMARY KEY (listingId, propertyId),
    FOREIGN KEY (listingId) REFERENCES ical_listings(id) ON DELETE CASCADE,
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
  , autoOptionType TEXT, autoEnabled INTEGER NOT NULL DEFAULT 0, autoPricingMode TEXT NOT NULL DEFAULT 'fixed', autoFullNightThreshold TEXT, optionProgressiveTiers TEXT NOT NULL DEFAULT '[]', countsAsBedLinen INTEGER NOT NULL DEFAULT 0, countsAsBathroomLinen INTEGER NOT NULL DEFAULT 0, linenIncludesSingle INTEGER NOT NULL DEFAULT 1, linenIncludesDouble INTEGER NOT NULL DEFAULT 1, linenIncludesBaby INTEGER NOT NULL DEFAULT 1, towelLargePerPerson INTEGER NOT NULL DEFAULT 1, towelMediumPerPerson INTEGER NOT NULL DEFAULT 0, towelSmallPerPerson INTEGER NOT NULL DEFAULT 1, breakfastTime TEXT DEFAULT '09:00', archivedAt TEXT, showsPlanningCard INTEGER NOT NULL DEFAULT 0, cardRepeat TEXT NOT NULL DEFAULT 'once', planningCardDate TEXT, planningCardTimes TEXT, scopeMigratedV2 INTEGER NOT NULL DEFAULT 0, countsAsBathMat INTEGER NOT NULL DEFAULT 0, displayToClient INTEGER NOT NULL DEFAULT 1, breakfastNotifyLeadMinutes INTEGER NOT NULL DEFAULT 30, category TEXT NOT NULL DEFAULT '', seedKey TEXT NOT NULL DEFAULT '', alwaysVisible INTEGER NOT NULL DEFAULT 0, isCancellationInsurance INTEGER NOT NULL DEFAULT 0, countsAsBathrobe INTEGER NOT NULL DEFAULT 0, stayWide INTEGER NOT NULL DEFAULT 0, vatClass TEXT, sellableExternally INTEGER NOT NULL DEFAULT 0, momentPricing INTEGER NOT NULL DEFAULT 0, momentPrices TEXT, momentClockResourceId INTEGER, purchaseReminder INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS "payment_links" (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER,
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
    basketJson TEXT, origin TEXT, qontoPaymentLinkId TEXT, qontoPaymentId TEXT, saleRef TEXT,
    CHECK (type IN ('deposit', 'balance', 'full', 'complement', 'installment', 'installment-deposit')),
    CHECK (status IN ('open', 'paid', 'expired', 'cancelled'))
  );

CREATE TABLE IF NOT EXISTS platforms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    commissionAccountNumber TEXT,
    hasVatOnCommission INTEGER NOT NULL DEFAULT 0
  , commissionPercent REAL NOT NULL DEFAULT 0, color TEXT,
    collectsTouristTax INTEGER NOT NULL DEFAULT 1,
    touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1, platformTakesDeposit INTEGER NOT NULL DEFAULT 0, payoutDueDays INTEGER NOT NULL DEFAULT 10, commissionVatRegime TEXT NOT NULL DEFAULT 'no_vat', countsAsDirect INTEGER NOT NULL DEFAULT 0, forbidsGuestChores INTEGER NOT NULL DEFAULT 0, babyBedFree INTEGER NOT NULL DEFAULT 0, relaysGuestEmail INTEGER NOT NULL DEFAULT 0, reviewWhereFr TEXT, reviewWhereEn TEXT);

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
    earliestCheckIn TEXT DEFAULT '13:00',
    latestCheckOut TEXT DEFAULT '13:00',
    cleaningHours REAL DEFAULT 3,
    defaultCautionAmount REAL DEFAULT 500,
    touristTaxPerDayPerPerson REAL DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  , touristTaxMode TEXT DEFAULT 'per_day_per_person', touristTaxPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0, nameArticle TEXT DEFAULT 'au', depositEnabled INTEGER NOT NULL DEFAULT 0, tariffRecipeId TEXT DEFAULT '', tariffRecipeVersion TEXT DEFAULT '', extraGuestPriceUnit TEXT DEFAULT 'per_stay', welcomePackCost REAL DEFAULT 0, platformCleaningFees TEXT DEFAULT '[]', emailHook TEXT NOT NULL DEFAULT '', emailHookEn TEXT NOT NULL DEFAULT '', parkingDistanceMeters INTEGER NOT NULL DEFAULT 0, nameArticleConfirmed INTEGER NOT NULL DEFAULT 0, pendingFacts TEXT NOT NULL DEFAULT '', cleaningIncluded INTEGER, towelsProvided INTEGER, bedLinenProvided INTEGER, poolSeasonStart TEXT NOT NULL DEFAULT '', poolSeasonEnd TEXT NOT NULL DEFAULT '');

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
    alwaysVisible INTEGER NOT NULL DEFAULT 0,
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
    updatedAt TEXT DEFAULT (datetime('now')), inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL DEFAULT NULL, soldeContribTtc REAL DEFAULT NULL, sasArrivalOrigin INTEGER NOT NULL DEFAULT 0, sasLineKey TEXT, quantity INTEGER NOT NULL DEFAULT 1, lineId INTEGER, source TEXT NOT NULL DEFAULT 'fiche', collectAt TEXT, collectAtDefault TEXT, soldAt TEXT, settlementRef TEXT, discountCents INTEGER NOT NULL DEFAULT 0, stayDiscountShareCents INTEGER NOT NULL DEFAULT 0, allowanceUsed TEXT, orderRef TEXT, vatRate REAL, vatClass TEXT, fulfilmentRef TEXT, articleRef TEXT, family TEXT, label TEXT, components TEXT, addedOnReopen INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS reservation_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    eventType TEXT NOT NULL DEFAULT 'update',
    changedFields TEXT NOT NULL DEFAULT '[]',
    createdAt TEXT DEFAULT (datetime('now'))
  );

-- specs/platforms/mail-intake-on-ical-arrival.md rule 10 — the « Réservations à compléter » lines the operator has seen.
CREATE TABLE IF NOT EXISTS unfilled_stay_acknowledgements (
    reservationId INTEGER PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
    acknowledgedAt TEXT NOT NULL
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

-- The three line tables (reservation_options, reservation_resources, reservation_custom_options) carry a stable `lineId`
-- (pricing-components rule 79) and the sale columns of rule 74; `lineId` is the key of the two catalogue line tables and the
-- article an index (rule 85). specs/pricing/pricing-components.md.
CREATE TABLE IF NOT EXISTS "reservation_options" (
    reservationId INTEGER NOT NULL,
    optionId INTEGER NOT NULL,
    quantity REAL DEFAULT 1,
    unitPrice REAL NOT NULL DEFAULT 0,
    billedUnits REAL NOT NULL DEFAULT 0,
    priceType TEXT NOT NULL DEFAULT 'per_stay',
    totalPrice REAL DEFAULT 0, offered INTEGER NOT NULL DEFAULT 0, inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL DEFAULT NULL, soldeContribTtc REAL DEFAULT NULL, cardOccurrences TEXT, cardPersons REAL, sasArrivalOrigin INTEGER NOT NULL DEFAULT 0, sasSessionUnits INTEGER, cardNights REAL, propertyId INTEGER, stayWide INTEGER NOT NULL DEFAULT 0, countFollowsParty INTEGER NOT NULL DEFAULT 0, lineId INTEGER, source TEXT NOT NULL DEFAULT 'fiche', collectAt TEXT, collectAtDefault TEXT, soldAt TEXT, settlementRef TEXT, discountCents INTEGER NOT NULL DEFAULT 0, stayDiscountShareCents INTEGER NOT NULL DEFAULT 0, allowanceUsed TEXT, orderRef TEXT, vatRate REAL, vatClass TEXT, fulfilmentRef TEXT, articleRef TEXT, family TEXT, label TEXT, components TEXT, addedOnReopen INTEGER NOT NULL DEFAULT 0, insurancePremiumCents INTEGER, insuranceMarginVatRate REAL,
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
    afterCancellation INTEGER, kind TEXT, amountCents INTEGER, origin TEXT, providerRefundRef TEXT,                      -- 1 recorded on a stay already cancelled, 0 before, NULL older rows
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
    vatRate   REAL NOT NULL DEFAULT 0, amountCents INTEGER, source TEXT, revenueBucket TEXT, lineRef TEXT, vatClass TEXT, taxAbsorbedCents INTEGER NOT NULL DEFAULT 0,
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

CREATE TABLE IF NOT EXISTS "reservation_resources" (
    reservationId INTEGER NOT NULL,
    resourceId INTEGER NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    unitPrice REAL NOT NULL DEFAULT 0,
    billedUnits REAL NOT NULL DEFAULT 0,
    priceType TEXT NOT NULL DEFAULT 'per_stay',
    totalPrice REAL NOT NULL DEFAULT 0, offered INTEGER NOT NULL DEFAULT 0, inComplement INTEGER NOT NULL DEFAULT 0, acompteContribTtc REAL DEFAULT NULL, soldeContribTtc REAL DEFAULT NULL, sessions TEXT, rankAfterMinutes INTEGER, lineId INTEGER, source TEXT NOT NULL DEFAULT 'fiche', collectAt TEXT, collectAtDefault TEXT, soldAt TEXT, settlementRef TEXT, discountCents INTEGER NOT NULL DEFAULT 0, stayDiscountShareCents INTEGER NOT NULL DEFAULT 0, allowanceUsed TEXT, orderRef TEXT, vatRate REAL, vatClass TEXT, fulfilmentRef TEXT, articleRef TEXT, family TEXT, label TEXT, components TEXT, addedOnReopen INTEGER NOT NULL DEFAULT 0,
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
    updatedAt TEXT DEFAULT (datetime('now')), cautionAmount REAL DEFAULT 0, cautionReceived INTEGER DEFAULT 0, cautionReceivedDate TEXT, cautionReturned INTEGER DEFAULT 0, cautionReturnedDate TEXT, sourceType TEXT NOT NULL DEFAULT 'manual', sourcePlatformKey TEXT, sourceIcalSourceId INTEGER, sourceIcalEventUid TEXT, icalSyncLocked INTEGER NOT NULL DEFAULT 0, checkInReady INTEGER DEFAULT 0, checkInDone INTEGER DEFAULT 0, checkOutDone INTEGER DEFAULT 0, blocksPreviousNight INTEGER NOT NULL DEFAULT 0, blocksNextNight INTEGER NOT NULL DEFAULT 0, touristTaxRate REAL DEFAULT 0, touristTaxTotal REAL DEFAULT 0, customPrice REAL, extraGuestSurchargeOffered INTEGER NOT NULL DEFAULT 0, icalOriginalSummary TEXT, depositPaidDate TEXT, balancePaidDate TEXT, complementAmount REAL NOT NULL DEFAULT 0, complementPaid INTEGER NOT NULL DEFAULT 0, complementPaidDate TEXT, clientGrossAmount REAL, platformCommissionAmount REAL, acompteCommissionAmount REAL, platformGrossAmount REAL, platformPayoutAmount REAL, platformTouristTaxAmount REAL, kind TEXT NOT NULL DEFAULT 'reservation', devisNumber TEXT, devisStatus TEXT, validUntil TEXT, convertedReservationId INTEGER, depositDisabled INTEGER NOT NULL DEFAULT 0, touristTaxInComplement INTEGER NOT NULL DEFAULT 0, accommodationAcompteContribTtc REAL DEFAULT NULL, accommodationSoldeContribTtc REAL DEFAULT NULL, touristTaxAcompteContribTtc REAL DEFAULT NULL, touristTaxSoldeContribTtc REAL DEFAULT NULL, pdfLanguage TEXT NOT NULL DEFAULT 'fr', breakfastTime TEXT, requestOrigin TEXT, depositAmountOverride REAL, endOfStayComplementAmount REAL NOT NULL DEFAULT 0, endOfStayComplementPaid INTEGER NOT NULL DEFAULT 0, endOfStayComplementPaidDate TEXT, endOfStayComplementDetail TEXT, arrivalSasDoneAt TEXT, departureSasDoneAt TEXT, breakfastCoffee INTEGER NOT NULL DEFAULT 0, breakfastTea INTEGER NOT NULL DEFAULT 0, breakfastChocolate INTEGER NOT NULL DEFAULT 0, breakfastMilk INTEGER NOT NULL DEFAULT 0, breakfastPastries INTEGER NOT NULL DEFAULT 0, breakfastCereals INTEGER NOT NULL DEFAULT 0, breakfastBread REAL NOT NULL DEFAULT 0, breakfastNotifiedDate TEXT, breakfastNote TEXT, departureHandoverNote TEXT, complementPaidCash INTEGER NOT NULL DEFAULT 0, endOfStayComplementPaidCash INTEGER NOT NULL DEFAULT 0, arrivalNotifiedAt TEXT, departureNotifiedAt TEXT, extinguisherSealOkAtArrival INTEGER, extinguisherSealOkAtDeparture INTEGER, bookingConflictAt TEXT, touristTaxDeclaredAt TEXT, publicToken TEXT, attributionChannel TEXT, attributionLabel TEXT, attribution TEXT, attributionAt TEXT, cancelledAt TEXT, cancellationReason TEXT, cancelledBy INTEGER, paymentAlertSnoozedUntil TEXT, depositPaidCash INTEGER NOT NULL DEFAULT 0, balancePaidCash INTEGER NOT NULL DEFAULT 0, depositPaidAtArrival INTEGER NOT NULL DEFAULT 0, balancePaidAtArrival INTEGER NOT NULL DEFAULT 0, arrivalPaymentGroup TEXT, complementPaidAtArrival INTEGER NOT NULL DEFAULT 0, arrivalPaymentReduction REAL, arrivalPaymentTip REAL, endOfStayComplementPaidAtDeparture INTEGER NOT NULL DEFAULT 0, touristTaxFrozenAt TEXT, touristTaxFrozenBaseHt REAL, touristTaxFrozenOccupants INTEGER, touristTaxFrozenUnitAmount REAL, supersededAt TEXT, supersededByReservationId INTEGER, supersededReason TEXT, complementCollectedTax REAL, complementPaidSplit TEXT, removedLineContribs TEXT, cautionWaived INTEGER NOT NULL DEFAULT 0, earlyArrivalDueTime TEXT, lateDepartureDueTime TEXT, stayDiscountMode TEXT, stayDiscountValue REAL, stayDiscountLabel TEXT, stayDiscountAmount REAL, stayDiscountShares TEXT, reservationNumber TEXT, emailLanguage TEXT NOT NULL DEFAULT 'fr', installmentsPaidAmount REAL NOT NULL DEFAULT 0, installmentsUnpaidAmount REAL NOT NULL DEFAULT 0, installmentsTarget REAL NOT NULL DEFAULT 0, installmentsLastPaidDate TEXT, installmentsClosed INTEGER NOT NULL DEFAULT 0, splitOffBooksAmount REAL NOT NULL DEFAULT 0, splitWaivedAmount REAL NOT NULL DEFAULT 0, splitWaivedCashAmount REAL NOT NULL DEFAULT 0, splitShortfallDue REAL NOT NULL DEFAULT 0, splitSoldeBooksShare REAL, numberRepairedAt TEXT, complementDeferredToCheckout INTEGER NOT NULL DEFAULT 0, complementAmountOverride REAL, endOfStayComplementAmountOverride REAL, complementAllocation TEXT, arrivalExtrasBaseline TEXT DEFAULT NULL, midStaySettledNotes TEXT DEFAULT NULL, touristTaxMissingAcknowledgedAt TEXT, breakfastComposedAt TEXT, platformOptionsAmount REAL, platformPenaltyAmount REAL NOT NULL DEFAULT 0, publicUpdatedAfterSendAt TEXT, operatorSeenAt TEXT, platformPaidGuests INTEGER, extraGuestComplementSurcharge REAL NOT NULL DEFAULT 0, extraGuestComplementCount INTEGER NOT NULL DEFAULT 0, platformPaidAdults INTEGER, touristTaxAddedGuestsAmount REAL NOT NULL DEFAULT 0, touristTaxAddedGuestsDeclaredAt TEXT, platformPaidOccupants INTEGER, touristTaxAddedGuestsAdults INTEGER, touristTaxDeclaredWithAddedAmount REAL, touristTaxDeclaredRow TEXT, touristTaxModeSnapshot TEXT, touristTaxSoldAdults INTEGER, touristTaxSoldOccupants INTEGER, touristTaxSoldParty TEXT, quoteOfferSnapshot TEXT, quoteInstallmentsOffered INTEGER, quoteInstallmentsCount INTEGER, vatPeriodId INTEGER REFERENCES vat_periods(id), discountTarget TEXT NOT NULL DEFAULT 'nights', discountAmountCents INTEGER, cancellationKeptCents INTEGER, cancellationIndemnityCents INTEGER, readsSaleLines INTEGER NOT NULL DEFAULT 0, storedExtraGuests TEXT, storedTouristTax TEXT, complementOfferedGaps TEXT,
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
    label TEXT,
    -- specs/payments/cheque-planned-bank-date.md §5: the day a cheque is expected on the account; NULL on every other line.
    plannedBankDate TEXT,
    -- specs/reservations/reservation-fiche-declutter.md §5: the number printed on a cheque, as text (leading zeros kept); NULL when not given.
    chequeNumber TEXT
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
    updatedAt TEXT DEFAULT (datetime('now')), isComplex INTEGER NOT NULL DEFAULT 0, slotDuration INTEGER NOT NULL DEFAULT 60, openTime TEXT NOT NULL DEFAULT '08:00', closeTime TEXT NOT NULL DEFAULT '22:00', closedDays TEXT NOT NULL DEFAULT '[]', openDays TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]', turnoverMinutes INTEGER NOT NULL DEFAULT 0, minimumUsageMinutes INTEGER NOT NULL DEFAULT 0, showsPlanningCard INTEGER NOT NULL DEFAULT 0, hourlyEveningStart TEXT, hourlyEveningRate REAL NOT NULL DEFAULT 0, hourlyExternalDayRate REAL NOT NULL DEFAULT 0, hourlyExternalEveningRate REAL NOT NULL DEFAULT 0, hourlyNextDayRate REAL, hourlyNextEveningRate REAL, hourlyExternalNextDayRate REAL, hourlyExternalNextEveningRate REAL, hourlyExternalWeekendDayRate REAL, hourlyExternalWeekendEveningRate REAL, hourlyExternalWeekendNextDayRate REAL, hourlyExternalWeekendNextEveningRate REAL, bookingHorizonMonths INTEGER NOT NULL DEFAULT 3, sessionMaxPeople INTEGER, equipmentArticleRef TEXT, equipmentIncludedExternal INTEGER NOT NULL DEFAULT 0, hourlyWeekendWindow TEXT, heatUpMinutes INTEGER NOT NULL DEFAULT 0, heatRetentionMinutes INTEGER NOT NULL DEFAULT 0, ignitionLeadMinutes INTEGER, bookingNoticeHours INTEGER NOT NULL DEFAULT 0, emailBookedText TEXT NOT NULL DEFAULT '', emailBookedTextEn TEXT NOT NULL DEFAULT '', vatClass TEXT, sellableExternally INTEGER NOT NULL DEFAULT 0,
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
    purchaseReminder INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );

CREATE TABLE IF NOT EXISTS purchase_reminder_log (
    source TEXT NOT NULL,
    sourceId INTEGER NOT NULL,
    optionId INTEGER NOT NULL,
    date TEXT NOT NULL,
    sentAt TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (source, sourceId, optionId, date)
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
  , firstName TEXT NOT NULL DEFAULT '', lastName TEXT NOT NULL DEFAULT '', companyName TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', lastLoginAt TEXT, emailChangedAt TEXT, twoFactorSnoozedUntil TEXT, isSupportAccount INTEGER NOT NULL DEFAULT 0);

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



-- uniq_ical_sources_property_platform (propertyId, platformKey, ifnull(listingId, 0)) is created by server/src/migrations/icalListingsMigration.js, after the
-- listingId column exists: replayed here, before the migrations, it would fail on a database that has no such index yet.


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

-- ---- tables added by the boot migrations of releases up to the last one the instance has installed (specs/tech/migrations-baseline.md) ----

CREATE TABLE IF NOT EXISTS booking_pace_cancellations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    propertyId INTEGER,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    totalSejour REAL NOT NULL DEFAULT 0,
    reservationCreatedAt TEXT,
    cancelledAt TEXT NOT NULL DEFAULT (datetime('now')),
    createdAt TEXT NOT NULL DEFAULT (datetime('now'))
  );

CREATE TABLE IF NOT EXISTS breakfast_fallback_done (
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (reservationId, date)
  );

CREATE TABLE IF NOT EXISTS client_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clientId INTEGER NOT NULL,
    eventType TEXT NOT NULL DEFAULT 'update',
    source TEXT NOT NULL DEFAULT '',
    actor TEXT,
    changesJson TEXT NOT NULL DEFAULT '[]',
    createdAt TEXT DEFAULT (datetime('now'))
  );

CREATE TABLE IF NOT EXISTS departure_line_deletes (id INTEGER PRIMARY KEY);

CREATE TABLE IF NOT EXISTS devis_number_retired (
    prefix        TEXT PRIMARY KEY,
    lastIncrement INTEGER NOT NULL
  );

CREATE TABLE IF NOT EXISTS devis_payment_events (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      devisId       INTEGER NOT NULL,
      kind          TEXT NOT NULL CHECK (kind IN ('confirmed', 'transfer-to-link')),
      reservationId INTEGER,
      creditId      TEXT NOT NULL DEFAULT '',
      choice        TEXT,
      amountCents   INTEGER,
      reason        TEXT,
      detail        TEXT,
      createdAt     TEXT NOT NULL DEFAULT (datetime('now')),
      resolvedAt    TEXT,
      UNIQUE (kind, devisId, creditId)
    );

CREATE TABLE IF NOT EXISTS email_mention_options (
      mentionId INTEGER NOT NULL REFERENCES email_mentions(id) ON DELETE CASCADE,
      optionId  INTEGER NOT NULL REFERENCES options(id) ON DELETE CASCADE,
      PRIMARY KEY (mentionId, optionId)
    );

CREATE TABLE IF NOT EXISTS email_mentions (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      section       TEXT    NOT NULL CHECK (section IN ('local', 'extras', 'kids')),
      offerFr       TEXT    NOT NULL DEFAULT '',
      offerEn       TEXT    NOT NULL DEFAULT '',
      bookedFr      TEXT    NOT NULL DEFAULT '',
      bookedEn      TEXT    NOT NULL DEFAULT '',
      priceSource   TEXT    NOT NULL DEFAULT 'min' CHECK (priceSource IN ('min', 'option')),
      priceOptionId INTEGER,
      sortOrder     INTEGER NOT NULL DEFAULT 0
    );

CREATE TABLE IF NOT EXISTS guest_email_sends (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupKey       TEXT    NOT NULL UNIQUE,
      stableKey      TEXT    NOT NULL,
      reservationId  INTEGER,
      clientId       INTEGER,
      seasonKey      TEXT,
      status         TEXT    NOT NULL,
      claimedAt      TEXT    NOT NULL DEFAULT (datetime('now')),
      sentAt         TEXT,
      recipientEmail TEXT    NOT NULL DEFAULT '',
      errorMessage   TEXT    NOT NULL DEFAULT '',
      emailLogId     INTEGER,
      CHECK (status IN ('claimed', 'sent', 'failed', 'skipped'))
    );



CREATE TABLE IF NOT EXISTS line_id_sequence (tbl TEXT PRIMARY KEY, last INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS notification_digest_items (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    digestKey TEXT NOT NULL,
    refId     INTEGER,
    kind      TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    takenAt   TEXT
  );

CREATE TABLE IF NOT EXISTS notification_digest_windows (
    digestKey       TEXT PRIMARY KEY,
    windowStartedAt TEXT NOT NULL
  );

CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tokenHash TEXT NOT NULL UNIQUE,
      expiresAt TEXT NOT NULL,
      usedAt TEXT,
      createdAt TEXT NOT NULL
    );

CREATE TABLE IF NOT EXISTS payment_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paymentRef TEXT,
    documentRef TEXT NOT NULL,
    lineRef TEXT,
    amountCents INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund')),
    at TEXT,
    refundId INTEGER,
    books INTEGER NOT NULL DEFAULT 1 CHECK (books IN (0, 1)),
    origin TEXT NOT NULL DEFAULT 'live' CHECK (origin IN ('backfill', 'live'))
  );

CREATE TABLE IF NOT EXISTS payment_allocations_dirty (reservationId INTEGER PRIMARY KEY);









CREATE TABLE IF NOT EXISTS property_arrival_facts (
      propertyId            INTEGER PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
      address               TEXT NOT NULL DEFAULT '',
      mapUrl                TEXT NOT NULL DEFAULT '',
      accessFr              TEXT NOT NULL DEFAULT '',
      accessEn              TEXT NOT NULL DEFAULT '',
      accessCodeEncrypted   TEXT NOT NULL DEFAULT '',
      wifiName              TEXT NOT NULL DEFAULT '',
      wifiPasswordEncrypted TEXT NOT NULL DEFAULT '',
      updatedAt             TEXT NOT NULL DEFAULT (datetime('now'))
    );

CREATE TABLE IF NOT EXISTS receipt_line_splits (
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    paidDate      TEXT NOT NULL,
    linesJson     TEXT NOT NULL,
    frozenAt      TEXT NOT NULL,
    PRIMARY KEY (reservationId, paidDate)
  );

CREATE TABLE IF NOT EXISTS refund_nettings (
    avoirId INTEGER NOT NULL REFERENCES reservation_refunds(id) ON DELETE CASCADE,
    refundId INTEGER NOT NULL REFERENCES reservation_refunds(id) ON DELETE CASCADE,
    PRIMARY KEY (avoirId, refundId)
  );

CREATE TABLE IF NOT EXISTS refund_obligations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    origin TEXT NOT NULL CHECK (origin IN ('basket', 'duplicatePayment', 'withdrawnLink', 'lineLowered', 'orderConflict', 'neverBooked')),
    paymentLinkId INTEGER,
    lineRef TEXT,
    amountCents INTEGER NOT NULL CHECK (amountCents > 0),
    reason TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'cancelled')),
    settledAt TEXT,
    settledBy TEXT,
    noteCents INTEGER NOT NULL DEFAULT 0
  );

CREATE TABLE IF NOT EXISTS reservation_number_retired (
    prefix        TEXT PRIMARY KEY,
    lastIncrement INTEGER NOT NULL
  );

CREATE TABLE IF NOT EXISTS reservation_platform_penalties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      amountCents INTEGER NOT NULL CHECK (amountCents > 0),
      reason TEXT NOT NULL,
      penaltyDate TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'fiche',
      payoutAdjustedFrom REAL,
      payoutAdjustedTo REAL,
      commissionAdjustedFrom REAL,
      commissionAdjustedTo REAL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      createdBy INTEGER
    );

CREATE TABLE IF NOT EXISTS reservation_stay_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('accommodation', 'touristTax')),
    label TEXT NOT NULL,
    totalCents INTEGER NOT NULL,
    vatClass TEXT NOT NULL,
    vatRate REAL,
    components TEXT,
    soldAt TEXT,
    amendedAt TEXT,
    UNIQUE (reservationId, kind)
  );











CREATE TABLE IF NOT EXISTS stay_text_flags (
      key            TEXT    NOT NULL,
      language       TEXT    NOT NULL,
      autoTranslated INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (key, language)
    );

CREATE TABLE IF NOT EXISTS stay_texts (
      key        TEXT    NOT NULL,
      propertyId INTEGER NOT NULL DEFAULT 0,
      fr         TEXT,
      en         TEXT,
      updatedAt  TEXT    NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (key, propertyId)
    );

CREATE TABLE IF NOT EXISTS suggested_articles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    contextKind TEXT NOT NULL,
    contextId   TEXT NOT NULL,
    articleRef  TEXT NOT NULL,
    position    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (contextKind, contextId, articleRef)
  );

CREATE TABLE IF NOT EXISTS support_access (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requestId TEXT NOT NULL UNIQUE,
      reason TEXT NOT NULL,
      requestedAt TEXT NOT NULL,
      decision TEXT,
      decidedBy INTEGER REFERENCES users(id) ON DELETE SET NULL,
      decidedAt TEXT,
      expiresAt TEXT,
      revokedAt TEXT,
      revokedBy INTEGER REFERENCES users(id) ON DELETE SET NULL
    );

CREATE TABLE IF NOT EXISTS support_access_links (
      jti TEXT PRIMARY KEY,
      accessId INTEGER NOT NULL REFERENCES support_access(id) ON DELETE CASCADE,
      usedAt TEXT NOT NULL
    );

CREATE TABLE IF NOT EXISTS support_access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      accessId INTEGER NOT NULL REFERENCES support_access(id) ON DELETE CASCADE,
      at TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT ''
    );

CREATE TABLE IF NOT EXISTS tariff_change_events (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      propertyId    INTEGER NOT NULL,
      kind          TEXT    NOT NULL,
      recipeId      TEXT    NOT NULL DEFAULT '',
      recipeVersion TEXT    NOT NULL DEFAULT '',
      occurredAt    TEXT    NOT NULL,
      source        TEXT    NOT NULL DEFAULT 'manual',
      note          TEXT    NOT NULL DEFAULT '',
      createdAt     TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
    );

CREATE TABLE IF NOT EXISTS user_backup_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      codeHash TEXT NOT NULL,
      usedAt TEXT
    );

CREATE TABLE IF NOT EXISTS user_push_channel_prefs (
      userId INTEGER NOT NULL,
      channel TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (userId, channel),
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    );

CREATE TABLE IF NOT EXISTS user_security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      at TEXT NOT NULL,
      event TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT ''
    );

CREATE TABLE IF NOT EXISTS user_two_factor (
      userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      method TEXT,
      secretEncrypted TEXT,
      enabledAt TEXT,
      pendingMethod TEXT,
      pendingSecretEncrypted TEXT,
      pendingFailures INTEGER NOT NULL DEFAULT 0,
      emailCodeHash TEXT,
      emailCodeExpiresAt TEXT,
      failedCount INTEGER NOT NULL DEFAULT 0,
      lockedUntil TEXT,
      lastTotpStep INTEGER
    , pendingStartedAt TEXT, pendingSends INTEGER NOT NULL DEFAULT 0, lastCodeSentAt TEXT, pendingTokenHash TEXT, actionCodeHash TEXT, actionCodeExpiresAt TEXT, mailsSent INTEGER NOT NULL DEFAULT 0, loginMailsSent INTEGER NOT NULL DEFAULT 0, loginMailsSince TEXT, mailsSince TEXT);

CREATE TABLE IF NOT EXISTS vat_external_rates (
    vatClass TEXT PRIMARY KEY,
    rate     REAL NOT NULL CHECK (rate >= 0 AND rate < 100)
  );

CREATE TABLE IF NOT EXISTS vat_periods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      regime TEXT NOT NULL CHECK (regime IN ('subject', 'not_subject')),
      rate REAL NOT NULL DEFAULT 0 CHECK (rate >= 0 AND rate <= 100),
      legalMention TEXT CHECK (legalMention IS NULL OR legalMention IN ('art_293_b', 'art_261_d_4')),
      basis TEXT NOT NULL CHECK (basis IN ('all', 'booking', 'arrival')),
      effectiveFrom TEXT,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      createdBy INTEGER REFERENCES users(id),
      note TEXT,
      movedFrom TEXT,
      repriced TEXT,
      CHECK ((regime = 'subject' AND legalMention IS NULL) OR (regime = 'not_subject' AND rate = 0 AND legalMention IS NOT NULL)),
      CHECK ((basis = 'all') = (effectiveFrom IS NULL))
    );


-- ---- indexs added by the boot migrations of releases up to the last one the instance has installed (specs/tech/migrations-baseline.md) ----

CREATE INDEX IF NOT EXISTS idx_booking_pace_cancellations_property ON booking_pace_cancellations(propertyId);

CREATE INDEX IF NOT EXISTS idx_client_history_client ON client_history(clientId);

CREATE INDEX IF NOT EXISTS idx_devis_payment_events_open ON devis_payment_events(kind, resolvedAt);

CREATE INDEX IF NOT EXISTS idx_email_log_mail_key ON email_log(mailKey);

CREATE INDEX IF NOT EXISTS idx_guest_email_sends_client ON guest_email_sends(clientId, sentAt);

CREATE INDEX IF NOT EXISTS idx_notification_digest_items_key ON notification_digest_items (digestKey, id);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(userId);

CREATE INDEX IF NOT EXISTS idx_payment_allocations_document ON payment_allocations (documentRef);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_allocations_key
    ON payment_allocations (COALESCE(paymentRef, ''), documentRef, COALESCE(lineRef, ''), kind, COALESCE(refundId, 0));

CREATE INDEX IF NOT EXISTS idx_payment_links_installment ON payment_links(installmentId);

CREATE INDEX IF NOT EXISTS idx_payment_settlements_target ON payment_settlements(reservationId, targetKind, targetKey);

CREATE INDEX IF NOT EXISTS idx_payment_tenders_settlement ON payment_tenders(settlementId);

CREATE INDEX IF NOT EXISTS idx_platform_penalties_res ON reservation_platform_penalties (reservationId);

CREATE INDEX IF NOT EXISTS idx_refund_obligations_reservation ON refund_obligations (reservationId, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_custom_options_line_id ON reservation_custom_options (lineId);

CREATE INDEX IF NOT EXISTS idx_reservation_options_article ON reservation_options (reservationId, optionId);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_options_line_id ON reservation_options (lineId);

CREATE INDEX IF NOT EXISTS idx_reservation_resources_article ON reservation_resources (reservationId, resourceId);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_resources_line_id ON reservation_resources (lineId);

CREATE INDEX IF NOT EXISTS idx_reservations_createdAt ON reservations(createdAt);











CREATE INDEX IF NOT EXISTS idx_support_access_log_access ON support_access_log(accessId);

CREATE INDEX IF NOT EXISTS idx_tariff_change_events_property ON tariff_change_events(propertyId, occurredAt);

CREATE INDEX IF NOT EXISTS idx_terms_acceptances_subject ON terms_acceptances (activity, subjectType, subjectRef);

CREATE INDEX IF NOT EXISTS idx_user_backup_codes_user ON user_backup_codes(userId);

CREATE INDEX IF NOT EXISTS idx_user_security_events_user ON user_security_events(userId);

CREATE UNIQUE INDEX IF NOT EXISTS ux_reservations_reservationNumber ON reservations(reservationNumber) WHERE reservationNumber IS NOT NULL;


-- ---- triggers added by the boot migrations of releases up to the last one the instance has installed (specs/tech/migrations-baseline.md) ----

CREATE TRIGGER IF NOT EXISTS client_history_goes_with_client AFTER DELETE ON clients
  BEGIN
    DELETE FROM client_history WHERE clientId = OLD.id;
  END;

CREATE TRIGGER IF NOT EXISTS devis_number_retire_on_delete
  AFTER DELETE ON reservations
  WHEN OLD.kind = 'devis' AND OLD.devisNumber GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9]*'
  BEGIN
    INSERT INTO devis_number_retired (prefix, lastIncrement)
      VALUES (substr(OLD.devisNumber, 1, 8), CAST(substr(OLD.devisNumber, 9) AS INTEGER))
      ON CONFLICT(prefix) DO UPDATE SET lastIncrement = MAX(lastIncrement, excluded.lastIncrement);
  END;

CREATE TRIGGER IF NOT EXISTS reservation_number_retire_on_delete
  AFTER DELETE ON reservations
  WHEN OLD.reservationNumber GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
    AND substr(OLD.reservationNumber, 7) NOT GLOB '*[^0-9]*'
  BEGIN
    INSERT INTO reservation_number_retired (prefix, lastIncrement)
      VALUES (substr(OLD.reservationNumber, 1, 6), CAST(substr(OLD.reservationNumber, 7) AS INTEGER))
      ON CONFLICT(prefix) DO UPDATE SET lastIncrement = MAX(lastIncrement, excluded.lastIncrement);
  END;

CREATE TRIGGER IF NOT EXISTS reservations_clear_added_guests_declared
    AFTER UPDATE OF complementPaid ON reservations
    WHEN COALESCE(NEW.complementPaid, 0) = 0 AND OLD.complementPaid = 1
    BEGIN UPDATE reservations SET touristTaxAddedGuestsDeclaredAt = NULL WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_tax_mode_snapshot_clear
      AFTER UPDATE OF balancePaid, complementPaid, touristTaxFrozenAt, touristTaxDeclaredAt ON reservations
      WHEN NEW.touristTaxModeSnapshot IS NOT NULL AND COALESCE(NEW.balancePaid, 0) = 0 AND COALESCE(NEW.complementPaid, 0) = 0
        AND NEW.touristTaxFrozenAt IS NULL AND NEW.touristTaxDeclaredAt IS NULL
      BEGIN UPDATE reservations SET touristTaxModeSnapshot = NULL WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_tax_mode_snapshot_insert
        AFTER INSERT ON reservations
        WHEN NEW.kind = 'reservation' AND NEW.touristTaxModeSnapshot IS NULL
      AND lower(COALESCE(NULLIF(TRIM(NEW.platform), ''), 'direct')) <> 'direct'
      AND (COALESCE(NEW.balancePaid, 0) = 1 OR COALESCE(NEW.complementPaid, 0) = 1 OR NEW.touristTaxFrozenAt IS NOT NULL OR NEW.touristTaxDeclaredAt IS NOT NULL)
        BEGIN UPDATE reservations SET touristTaxModeSnapshot = COALESCE(
      (SELECT CASE WHEN pl.collectsTouristTax = 0 THEN 'owner' WHEN pl.touristTaxRemittedByPlatform = 0 THEN 'platform_reversed' ELSE 'platform' END
         FROM platforms pl WHERE lower(pl.name) = lower(NEW.platform) LIMIT 1),
      (SELECT CASE WHEN pl.collectsTouristTax = 0 THEN 'owner' WHEN pl.touristTaxRemittedByPlatform = 0 THEN 'platform_reversed' ELSE 'platform' END
         FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
        WHERE lower(s.platformKey) = lower(NEW.platform) OR lower(s.platformLabel) = lower(NEW.platform) LIMIT 1),
      'platform') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_tax_mode_snapshot_update
        AFTER UPDATE OF balancePaid, complementPaid, touristTaxFrozenAt, touristTaxDeclaredAt ON reservations
        WHEN NEW.kind = 'reservation' AND NEW.touristTaxModeSnapshot IS NULL
      AND lower(COALESCE(NULLIF(TRIM(NEW.platform), ''), 'direct')) <> 'direct'
      AND (COALESCE(NEW.balancePaid, 0) = 1 OR COALESCE(NEW.complementPaid, 0) = 1 OR NEW.touristTaxFrozenAt IS NOT NULL OR NEW.touristTaxDeclaredAt IS NOT NULL)
        BEGIN UPDATE reservations SET touristTaxModeSnapshot = COALESCE(
      (SELECT CASE WHEN pl.collectsTouristTax = 0 THEN 'owner' WHEN pl.touristTaxRemittedByPlatform = 0 THEN 'platform_reversed' ELSE 'platform' END
         FROM platforms pl WHERE lower(pl.name) = lower(NEW.platform) LIMIT 1),
      (SELECT CASE WHEN pl.collectsTouristTax = 0 THEN 'owner' WHEN pl.touristTaxRemittedByPlatform = 0 THEN 'platform_reversed' ELSE 'platform' END
         FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
        WHERE lower(s.platformKey) = lower(NEW.platform) OR lower(s.platformLabel) = lower(NEW.platform) LIMIT 1),
      'platform') WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_tax_sold_party_clear
      AFTER UPDATE OF balancePaid ON reservations
      WHEN NEW.touristTaxSoldAdults IS NOT NULL AND COALESCE(NEW.balancePaid, 0) = 0
      BEGIN UPDATE reservations SET touristTaxSoldAdults = NULL, touristTaxSoldOccupants = NULL WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_tax_sold_party_insert
        AFTER INSERT ON reservations
        WHEN NEW.kind = 'reservation' AND NEW.touristTaxSoldAdults IS NULL
      AND lower(COALESCE(NULLIF(TRIM(NEW.platform), ''), 'direct')) <> 'direct' AND COALESCE(NEW.balancePaid, 0) = 1
        BEGIN UPDATE reservations SET touristTaxSoldAdults = COALESCE(NEW.adults, 1), touristTaxSoldOccupants = COALESCE(NEW.adults, 1) + COALESCE(NEW.teens, 0) + COALESCE(NEW.children, 0) WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS reservations_tax_sold_party_update
        AFTER UPDATE OF balancePaid ON reservations
        WHEN NEW.kind = 'reservation' AND NEW.touristTaxSoldAdults IS NULL
      AND lower(COALESCE(NULLIF(TRIM(NEW.platform), ''), 'direct')) <> 'direct' AND COALESCE(NEW.balancePaid, 0) = 1
        BEGIN UPDATE reservations SET touristTaxSoldAdults = COALESCE(NEW.adults, 1), touristTaxSoldOccupants = COALESCE(NEW.adults, 1) + COALESCE(NEW.teens, 0) + COALESCE(NEW.children, 0) WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_payment_settlements_delete AFTER DELETE ON payment_settlements
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (OLD.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_payment_settlements_insert AFTER INSERT ON payment_settlements
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_payment_settlements_update AFTER UPDATE ON payment_settlements
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_custom_options_delete AFTER DELETE ON reservation_custom_options
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (OLD.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_custom_options_insert AFTER INSERT ON reservation_custom_options
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_installments_delete AFTER DELETE ON reservation_installments
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (OLD.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_installments_insert AFTER INSERT ON reservation_installments
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_installments_update AFTER UPDATE ON reservation_installments
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_options_delete AFTER DELETE ON reservation_options
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (OLD.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_options_insert AFTER INSERT ON reservation_options
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_refunds_delete AFTER DELETE ON reservation_refunds
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (OLD.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_refunds_insert AFTER INSERT ON reservation_refunds
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_refunds_update AFTER UPDATE ON reservation_refunds
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_resources_delete AFTER DELETE ON reservation_resources
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (OLD.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_reservation_resources_insert AFTER INSERT ON reservation_resources
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.reservationId); END;

CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_stay_updated AFTER UPDATE OF depositPaid, depositPaidCash, depositPaidDate, depositAmount, balancePaid, balancePaidCash, balancePaidDate, balanceAmount, complementPaid, complementPaidCash, complementPaidDate, complementAmount, complementPaidSplit, endOfStayComplementPaid, endOfStayComplementPaidCash, endOfStayComplementPaidDate, endOfStayComplementAmount, endOfStayComplementDetail, midStaySettledNotes, removedLineContribs, accommodationAcompteContribTtc, accommodationSoldeContribTtc, touristTaxAcompteContribTtc, touristTaxSoldeContribTtc ON reservations
      BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.id); END;

CREATE TRIGGER IF NOT EXISTS trg_departure_line_guard BEFORE DELETE ON reservation_custom_options
    WHEN COALESCE(OLD.sasLineKey, '') LIKE 'departure:%'
      AND EXISTS (SELECT 1 FROM reservations WHERE id = OLD.reservationId)
      AND NOT EXISTS (SELECT 1 FROM departure_line_deletes WHERE id = OLD.id)
    BEGIN SELECT RAISE(ABORT, 'Lignes de départ enregistrées par GuestFlow 4.2.0 : réinstaller 4.2.0 ou plus récent pour modifier cette fiche.'); END;

CREATE TRIGGER IF NOT EXISTS trg_payment_allocations_stay_deleted AFTER DELETE ON reservations
    BEGIN DELETE FROM payment_allocations WHERE documentRef = 'reservation:' || OLD.id; END;

CREATE TRIGGER IF NOT EXISTS trg_payment_links_legacy_insert AFTER INSERT ON payment_links
    WHEN NEW.qontoPaymentLinkId IS NOT NEW.providerLinkId OR NEW.qontoPaymentId IS NOT NEW.providerPaymentId
    BEGIN UPDATE payment_links SET qontoPaymentLinkId = COALESCE(NEW.providerLinkId, NEW.qontoPaymentLinkId), providerLinkId = COALESCE(NEW.providerLinkId, NEW.qontoPaymentLinkId), qontoPaymentId = COALESCE(NEW.providerPaymentId, NEW.qontoPaymentId), providerPaymentId = COALESCE(NEW.providerPaymentId, NEW.qontoPaymentId) WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_payment_links_providerLinkId_to_qontoPaymentLinkId AFTER UPDATE OF providerLinkId ON payment_links
      WHEN NEW.providerLinkId IS NOT OLD.providerLinkId AND NEW.qontoPaymentLinkId IS NOT NEW.providerLinkId
      BEGIN UPDATE payment_links SET qontoPaymentLinkId = NEW.providerLinkId WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_payment_links_providerPaymentId_to_qontoPaymentId AFTER UPDATE OF providerPaymentId ON payment_links
      WHEN NEW.providerPaymentId IS NOT OLD.providerPaymentId AND NEW.qontoPaymentId IS NOT NEW.providerPaymentId
      BEGIN UPDATE payment_links SET qontoPaymentId = NEW.providerPaymentId WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_payment_links_qontoPaymentId_to_providerPaymentId AFTER UPDATE OF qontoPaymentId ON payment_links
      WHEN NEW.qontoPaymentId IS NOT OLD.qontoPaymentId AND NEW.providerPaymentId IS OLD.providerPaymentId AND NEW.providerPaymentId IS NOT NEW.qontoPaymentId
      BEGIN UPDATE payment_links SET providerPaymentId = NEW.qontoPaymentId WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_payment_links_qontoPaymentLinkId_to_providerLinkId AFTER UPDATE OF qontoPaymentLinkId ON payment_links
      WHEN NEW.qontoPaymentLinkId IS NOT OLD.qontoPaymentLinkId AND NEW.providerLinkId IS OLD.providerLinkId AND NEW.providerLinkId IS NOT NEW.qontoPaymentLinkId
      BEGIN UPDATE payment_links SET providerLinkId = NEW.qontoPaymentLinkId WHERE id = NEW.id; END;

CREATE TRIGGER IF NOT EXISTS trg_reservation_custom_options_line_id AFTER INSERT ON reservation_custom_options WHEN NEW.lineId IS NULL
      BEGIN
        UPDATE line_id_sequence SET last = last + 1 WHERE tbl = 'reservation_custom_options';
        UPDATE reservation_custom_options SET lineId = (SELECT last FROM line_id_sequence WHERE tbl = 'reservation_custom_options') WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER IF NOT EXISTS trg_reservation_options_line_id AFTER INSERT ON reservation_options WHEN NEW.lineId IS NULL
      BEGIN
        UPDATE line_id_sequence SET last = last + 1 WHERE tbl = 'reservation_options';
        UPDATE reservation_options SET lineId = (SELECT last FROM line_id_sequence WHERE tbl = 'reservation_options') WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER IF NOT EXISTS trg_reservation_resources_line_id AFTER INSERT ON reservation_resources WHEN NEW.lineId IS NULL
      BEGIN
        UPDATE line_id_sequence SET last = last + 1 WHERE tbl = 'reservation_resources';
        UPDATE reservation_resources SET lineId = (SELECT last FROM line_id_sequence WHERE tbl = 'reservation_resources') WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER IF NOT EXISTS trg_reservations_vat_period AFTER INSERT ON reservations
    WHEN NEW.vatPeriodId IS NULL
    BEGIN
      UPDATE reservations SET vatPeriodId = COALESCE((
        SELECT p.id FROM vat_periods p
        WHERE p.basis = 'all'
           OR (p.basis = 'booking' AND date(NEW.createdAt, 'localtime') >= p.effectiveFrom)
           OR (p.basis = 'arrival' AND NEW.startDate >= p.effectiveFrom)
        ORDER BY p.id DESC LIMIT 1), (SELECT MIN(id) FROM vat_periods))
      WHERE id = NEW.id;
    END;

CREATE TRIGGER IF NOT EXISTS users_support_account_inert
    BEFORE UPDATE ON users
    WHEN OLD.isSupportAccount = 1
      AND (NEW.isActive IS NOT OLD.isActive OR NEW.passwordHash IS NOT OLD.passwordHash
           OR NEW.isSupportAccount IS NOT 1)
    BEGIN
      SELECT RAISE(ABORT, 'SUPPORT_ACCOUNT_LOCKED');
    END;
