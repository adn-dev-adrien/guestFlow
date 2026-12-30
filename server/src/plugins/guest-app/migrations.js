/**
 * Every table of the guest app (specs/guest-app/guest-app.md §5), in their final shape, in one idempotent migration. No core column and
 * no foreign key: an order or a session must outlive a deleted reservation, and a deactivated plugin
 * keeps its rows (rule 22).
 */

const TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS guest_app_lodgings (
    propertyId            INTEGER PRIMARY KEY,
    enabled               INTEGER NOT NULL DEFAULT 0,
    lodgingCode           TEXT UNIQUE,
    heroMediaId           INTEGER,
    modulesJson           TEXT,
    wifiAvailable         INTEGER NOT NULL DEFAULT 0,
    wifiNetwork           TEXT,
    wifiPasswordEncrypted TEXT,
    wifiNote              TEXT,
    contactsJson          TEXT,
    bookletSeededAt       TEXT
  );
  CREATE TABLE IF NOT EXISTS guest_app_items (
    kind               TEXT NOT NULL CHECK (kind IN ('option', 'resource')),
    itemId             INTEGER NOT NULL,
    sold               INTEGER NOT NULL DEFAULT 0,
    mediaId            INTEGER,
    shortDescriptionFr TEXT,
    shortDescriptionEn TEXT,
    maxQuantity        INTEGER NOT NULL DEFAULT 10,
    needsStaff         INTEGER NOT NULL DEFAULT 0,
    leadMinutes        INTEGER NOT NULL DEFAULT 30,
    sortOrder          INTEGER,
    stockTracked       INTEGER NOT NULL DEFAULT 0,
    stockQuantity      INTEGER,
    stockSetAt         TEXT,
    stockSetBy         TEXT,
    stockSetQuantity   INTEGER,
    stockAlertBelow    INTEGER,
    soldOut            INTEGER NOT NULL DEFAULT 0,
    stockLowPushedAt   TEXT,
    stockOutPushedAt   TEXT,
    offeredInPlace     INTEGER CHECK (offeredInPlace IN (0, 1)),
    PRIMARY KEY (kind, itemId)
  );
  CREATE TABLE IF NOT EXISTS guest_app_stock_counts (
    reservationId INTEGER NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('option', 'resource')),
    itemId        INTEGER NOT NULL,
    quantity      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (reservationId, kind, itemId)
  );
  CREATE TABLE IF NOT EXISTS guest_app_service_hours (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    fromTime   TEXT NOT NULL,
    toTime     TEXT NOT NULL,
    propertyId INTEGER
  );
  CREATE TABLE IF NOT EXISTS guest_app_service_exceptions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    date       TEXT NOT NULL,
    propertyId INTEGER,
    closed     INTEGER NOT NULL DEFAULT 0,
    rangesJson TEXT
  );
  CREATE TABLE IF NOT EXISTS guest_sessions (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    tokenHash         TEXT NOT NULL UNIQUE,
    propertyId        INTEGER,
    reservationId     INTEGER,
    resourceBookingId INTEGER,
    mode              TEXT NOT NULL CHECK (mode IN ('stay', 'preArrival', 'visitor', 'before', 'session', 'ended')),
    origin            TEXT NOT NULL CHECK (origin IN ('link', 'poster', 'lookup', 'demo')),
    stayLinkId        INTEGER,
    createdAt         TEXT NOT NULL,
    lastSeenAt        TEXT NOT NULL,
    expiresAt         TEXT NOT NULL,
    demoLinkId        INTEGER,
    demoMoment        TEXT CHECK (demoMoment IN ('preArrival', 'stay', 'ended')),
    demoResourceId    INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_guest_sessions_expiry ON guest_sessions(expiresAt);
  CREATE TABLE IF NOT EXISTS guest_stay_links (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId  INTEGER NOT NULL,
    tokenEncrypted TEXT NOT NULL,
    tokenHash      TEXT NOT NULL UNIQUE,
    createdAt      TEXT NOT NULL,
    revokedAt      TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_stay_links_live ON guest_stay_links(reservationId) WHERE revokedAt IS NULL;
  CREATE TABLE IF NOT EXISTS guest_booklet_pages (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    slug         TEXT NOT NULL,
    icon         TEXT,
    coverMediaId INTEGER,
    titleFr      TEXT NOT NULL DEFAULT '',
    titleEn      TEXT,
    placeholder  INTEGER NOT NULL DEFAULT 0,
    updatedAt    TEXT
  );
  CREATE TABLE IF NOT EXISTS guest_booklet_placements (
    pageId     INTEGER NOT NULL,
    propertyId INTEGER NOT NULL,
    sortOrder  INTEGER NOT NULL DEFAULT 0,
    published  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (pageId, propertyId)
  );
  CREATE TABLE IF NOT EXISTS guest_booklet_blocks (
    id                     INTEGER PRIMARY KEY AUTOINCREMENT,
    pageId                 INTEGER NOT NULL,
    sortOrder              INTEGER NOT NULL DEFAULT 0,
    onlyForPropertyIdsJson TEXT,
    type                   TEXT NOT NULL,
    dataJson               TEXT NOT NULL DEFAULT '{}',
    updatedAt              TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_guest_booklet_blocks_page ON guest_booklet_blocks(pageId, sortOrder);
  CREATE INDEX IF NOT EXISTS idx_guest_booklet_placements_property ON guest_booklet_placements(propertyId, sortOrder);
  CREATE TABLE IF NOT EXISTS guest_booklet_versions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId   INTEGER NOT NULL,
    publishedAt  TEXT NOT NULL,
    publishedBy  INTEGER,
    snapshotJson TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_guest_booklet_versions_property ON guest_booklet_versions(propertyId, id);
  CREATE TABLE IF NOT EXISTS guest_media (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    path      TEXT NOT NULL,
    width     INTEGER,
    height    INTEGER,
    altFr     TEXT,
    altEn     TEXT,
    createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS guest_orders (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId     INTEGER,
    resourceBookingId INTEGER,
    sessionId         INTEGER,
    payment           TEXT NOT NULL CHECK (payment IN ('card', 'note', 'none')),
    status            TEXT NOT NULL CHECK (status IN ('awaiting_payment', 'confirmed', 'paid', 'delivered', 'expired', 'paid_conflict', 'abandoned', 'cancelled')),
    linesJson         TEXT NOT NULL,
    total             REAL NOT NULL DEFAULT 0,
    deliverAt         TEXT,
    deliverMoved      INTEGER NOT NULL DEFAULT 0,
    fulfilment        TEXT NOT NULL DEFAULT 'delivery' CHECK (fulfilment IN ('delivery', 'pickup')),
    pickupPlace       TEXT,
    heldUntil         TEXT,
    paymentLinkId     INTEGER,
    paymentUrl        TEXT,
    createdAt         TEXT NOT NULL,
    confirmedAt       TEXT,
    paidAt            TEXT,
    closedAt          TEXT,
    deliveredAt       TEXT,
    deliveredBy       INTEGER,
    deferredCents     INTEGER NOT NULL DEFAULT 0,
    clientKey         TEXT,
    collectAt         TEXT NOT NULL DEFAULT 'departure' CHECK (collectAt IN ('arrival', 'departure')),
    cancelledAt       TEXT,
    cancelReason      TEXT,
    amendmentsJson    TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_guest_orders_reservation ON guest_orders(reservationId);
  CREATE INDEX IF NOT EXISTS idx_guest_orders_booking ON guest_orders(resourceBookingId);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_orders_client_key ON guest_orders(sessionId, clientKey) WHERE clientKey IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_guest_orders_held ON guest_orders(heldUntil);
  CREATE INDEX IF NOT EXISTS idx_guest_orders_status ON guest_orders(status, deliverAt);

  CREATE TABLE IF NOT EXISTS guest_note_payments (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    amountCents   INTEGER NOT NULL,
    snapshotJson  TEXT NOT NULL,
    paymentLinkId INTEGER,
    paymentUrl    TEXT,
    status        TEXT NOT NULL DEFAULT 'open',
    createdAt     TEXT NOT NULL,
    paidAt        TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_guest_note_payments_reservation ON guest_note_payments(reservationId);
  CREATE TABLE IF NOT EXISTS guest_home_blocks (
    propertyId  INTEGER NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('outdoor', 'rooms', 'lights', 'rain', 'energy', 'grid')),
    position    INTEGER NOT NULL,
    "on"        INTEGER NOT NULL DEFAULT 0,
    equipmentId TEXT,
    itemsJson   TEXT NOT NULL DEFAULT '[]',
    updatedAt   TEXT NOT NULL,
    PRIMARY KEY (propertyId, kind)
  );
  CREATE TABLE IF NOT EXISTS guest_demo_links (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    tokenEncrypted TEXT NOT NULL,
    tokenHash      TEXT NOT NULL UNIQUE,
    createdAt      TEXT NOT NULL,
    revokedAt      TEXT
  );

  CREATE TABLE IF NOT EXISTS guest_app_places (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    category       TEXT NOT NULL,
    name_fr        TEXT NOT NULL,
    name_en        TEXT,
    commune        TEXT NOT NULL,
    lat            REAL NOT NULL,
    lng            REAL NOT NULL,
    drive_minutes  INTEGER NOT NULL,
    waste_kind     TEXT,
    accepts        TEXT,
    energies       TEXT,
    phone          TEXT,
    note_fr        TEXT,
    note_en        TEXT,
    hours          TEXT,
    published      INTEGER NOT NULL DEFAULT 1,
    verified_on    TEXT NOT NULL,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_guest_app_places_published ON guest_app_places(published, category);

  CREATE TABLE IF NOT EXISTS guest_arrival_times (
    reservationId INTEGER PRIMARY KEY,
    startDate     TEXT NOT NULL,
    time          TEXT NOT NULL,
    answeredAt    TEXT NOT NULL,
    checkOutTime  TEXT,
    endDate       TEXT
  );
  CREATE TABLE IF NOT EXISTS guest_bath_shifts (
    reservationId INTEGER NOT NULL,
    resourceId    INTEGER NOT NULL,
    date          TEXT NOT NULL,
    originalStart TEXT NOT NULL,
    currentStart  TEXT NOT NULL,
    PRIMARY KEY (reservationId, resourceId, date, originalStart)
  );

  CREATE TABLE IF NOT EXISTS guest_arrival_saves (
    sessionId  INTEGER NOT NULL,
    clientKey  TEXT NOT NULL,
    answerJson TEXT NOT NULL,
    createdAt  TEXT NOT NULL,
    PRIMARY KEY (sessionId, clientKey)
  );

  CREATE TABLE IF NOT EXISTS guest_session_links (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    resourceBookingId  INTEGER NOT NULL,
    tokenEnc           TEXT NOT NULL,
    tokenHash          TEXT NOT NULL UNIQUE,
    createdAt          TEXT NOT NULL,
    revokedAt          TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_session_links_live ON guest_session_links(resourceBookingId) WHERE revokedAt IS NULL;
  CREATE TABLE IF NOT EXISTS guest_app_bath_spaces (
    resourceId   INTEGER PRIMARY KEY,
    enabled      INTEGER NOT NULL DEFAULT 0,
    modulesJson  TEXT,
    heroMediaId  INTEGER,
    giftUrl      TEXT,
    bookUrl      TEXT,
    contactsJson TEXT,
    updatedAt    TEXT
  );

  CREATE TABLE IF NOT EXISTS guest_app_subject_values (
    type       TEXT NOT NULL,
    instanceId TEXT NOT NULL,
    valuesJson TEXT NOT NULL,
    updatedAt  TEXT,
    PRIMARY KEY (type, instanceId)
  );

  CREATE TABLE IF NOT EXISTS guest_arrival_signals (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId     INTEGER UNIQUE REFERENCES reservations(id) ON DELETE CASCADE,
    resourceBookingId INTEGER UNIQUE,
    signalledAt       TEXT NOT NULL,
    createdAt         TEXT NOT NULL,
    CHECK ((reservationId IS NULL) <> (resourceBookingId IS NULL))
  );
`;

// specs/guest-app/guest-app-ev-charging.md §5 — a charge per payer of the garage socket, and the plug-in session in progress (one row).
const EV_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS guest_ev_charges (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId     INTEGER NOT NULL,
    chargerId         TEXT NOT NULL,
    priceCentsPerKwh  INTEGER NOT NULL,
    startedAt         TEXT NOT NULL,
    startIndex        REAL NOT NULL,
    indexUnit         TEXT,
    startedBy         TEXT,
    endedAt           TEXT,
    endIndex          REAL,
    endIndexReadAt    TEXT,
    endedBy           TEXT,
    energyDeciKwh     INTEGER,
    amountCents       INTEGER,
    lineId            INTEGER,
    lineLabel         TEXT,
    flag              TEXT CHECK (flag IS NULL OR flag IN ('stale-index', 'meter-reset', 'no-index', 'sale-refused'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_ev_charges_current ON guest_ev_charges((1)) WHERE endedAt IS NULL;
  CREATE INDEX IF NOT EXISTS idx_guest_ev_charges_stay ON guest_ev_charges(reservationId);
  CREATE TABLE IF NOT EXISTS guest_ev_session (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    chargerId  TEXT NOT NULL,
    startedAt  TEXT NOT NULL,
    startIndex REAL,
    pushedAt   TEXT,
    idleSince  TEXT
  );
`;

const TABLES = Object.freeze([
  'guest_app_lodgings', 'guest_app_items', 'guest_app_stock_counts', 'guest_app_service_hours', 'guest_app_service_exceptions',
  'guest_sessions', 'guest_stay_links', 'guest_booklet_pages', 'guest_booklet_placements', 'guest_booklet_blocks',
  'guest_booklet_versions', 'guest_media', 'guest_orders', 'guest_home_blocks', 'guest_app_places', 'guest_demo_links',
  'guest_arrival_times', 'guest_bath_shifts', 'guest_arrival_saves', 'guest_session_links', 'guest_app_bath_spaces', 'guest_app_subject_values',
  'guest_arrival_signals', 'guest_bed_assignments', 'guest_overflow_links', 'guest_ev_charges', 'guest_ev_session', 'guest_estate_cards',
]);

// specs/guest-app/guest-app-party-and-beds.md §5 — the beds a guest placed on the plan of the lodging, one row per stay, no foreign key (a deactivated plugin keeps its rows, rule 22).
const BED_ASSIGNMENTS_SQL = `
  CREATE TABLE IF NOT EXISTS guest_bed_assignments (
    reservationId INTEGER PRIMARY KEY,
    bedsJson      TEXT NOT NULL,
    cotsJson      TEXT NOT NULL,
    message       TEXT NOT NULL DEFAULT '',
    planHash      TEXT NOT NULL,
    validatedAt   TEXT NOT NULL,
    updatedAt     TEXT NOT NULL
  );
`;

// specs/guest-app/guest-app-party-and-beds.md §5 — the reservation of the overflow lodging created with a stay's addition, one per stay.
const OVERFLOW_LINKS_SQL = `
  CREATE TABLE IF NOT EXISTS guest_overflow_links (
    reservationId         INTEGER PRIMARY KEY,
    overflowReservationId INTEGER NOT NULL UNIQUE,
    createdAt             TEXT NOT NULL
  );
`;

// specs/guest-app/guest-app-estate-map.md §5 — the cards of the estate map; a video of the library carries its `kind` and its poster.
const ESTATE_CARDS_SQL = `
  CREATE TABLE IF NOT EXISTS guest_estate_cards (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    teaser       TEXT,
    coverMediaId INTEGER,
    lat          REAL,
    lng          REAL,
    zoom         REAL NOT NULL,
    bearing      REAL NOT NULL,
    pitch        REAL NOT NULL,
    blocks       TEXT NOT NULL,
    sortOrder    INTEGER NOT NULL,
    published    INTEGER NOT NULL DEFAULT 0,
    fromArrival  INTEGER NOT NULL DEFAULT 0,
    createdAt    TEXT NOT NULL,
    updatedAt    TEXT NOT NULL
  );
`;

function estateMapUp(db) {
  db.exec(ESTATE_CARDS_SQL);
  const columns = db.prepare('PRAGMA table_info(guest_media)').all();
  if (!columns.some((c) => c.name === 'kind')) db.exec("ALTER TABLE guest_media ADD COLUMN kind TEXT NOT NULL DEFAULT 'image'");
  if (!columns.some((c) => c.name === 'posterMediaId')) db.exec('ALTER TABLE guest_media ADD COLUMN posterMediaId INTEGER');
}

// specs/plugins/plugin-removal-resilience.md rule 22 — after an erase and a reinstall the id counter restarts above the orders the stays' lines still cite,
// and above the orders a card payment link still names (an unpaid order is cited by its link only, rule 108; loop t2 D2-2).
const ORDER_REF_SOURCES = ['read_reservation_options', 'read_reservation_resources', 'read_reservation_custom_options'].map((table) => ({ table, column: 'orderRef' }));

const keepOrderIdsCited = (db) => {
  const { highestCitedId, highestBasketRef, raiseCounter } = require('../sdk/citedIdCounterFloor');
  raiseCounter(db, 'guest_orders', Math.max(highestCitedId(db, 'order:', ORDER_REF_SOURCES), highestBasketRef(db, 'guestOrder')));
};

const MIGRATIONS = Object.freeze([
  { name: 'guest_app_tables_v1', up: (db) => db.exec(TABLES_SQL) },
  { name: 'guest_orders_counter_floor_v5', up: keepOrderIdsCited },
  {
    // specs/tech/prune-run-migrations.md rule 10 — the later entries are folded into the tables above; a database older than the newest of them
    // (`guest_arrival_signals`) is refused: the plugin stays off until GuestFlow v4.32.0 has been installed.
    name: 'release_floor_v4_32_0',
    up: (db) => {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'guest_arrival_signals'").get()) {
        throw new Error('guest-app : base antérieure à guest-app 1.26.0 (table guest_arrival_signals) — installer d\'abord GuestFlow v4.32.0');
      }
    },
  },
  {
    // specs/emails/stay-app-from-booking.md rule 3quater — the orders already on the books were taken under the old rule: they count as converted.
    name: 'guest_orders_preorder_checked_v1',
    up: (db) => {
      if (db.prepare('PRAGMA table_info(guest_orders)').all().some((c) => c.name === 'preorderCheckedAt')) return;
      db.exec('ALTER TABLE guest_orders ADD COLUMN preorderCheckedAt TEXT');
      db.exec('UPDATE guest_orders SET preorderCheckedAt = createdAt');
    },
  },
  {
    // specs/guest-app/guest-app-party-and-beds.md §5 — the beds a guest placed on the plan of the lodging.
    name: 'guest_bed_assignments_v1',
    up: (db) => db.exec(BED_ASSIGNMENTS_SQL),
  },
  {
    name: 'guest_overflow_links_v1',
    up: (db) => db.exec(OVERFLOW_LINKS_SQL),
  },
  {
    // specs/guest-app/guest-app-early-late-booking.md rule 22 — the answer records the departure beside the arrival.
    name: 'guest_arrival_times_departure_v1',
    up: (db) => {
      const columns = db.prepare('PRAGMA table_info(guest_arrival_times)').all();
      if (!columns.some((c) => c.name === 'checkOutTime')) db.exec('ALTER TABLE guest_arrival_times ADD COLUMN checkOutTime TEXT');
      if (!columns.some((c) => c.name === 'endDate')) db.exec('ALTER TABLE guest_arrival_times ADD COLUMN endDate TEXT');
    },
  },
  { name: 'guest_ev_charging_v1', up: (db) => db.exec(EV_TABLES_SQL) },
  { name: 'guest_estate_map_v1', up: estateMapUp },
]);

module.exports = { MIGRATIONS, TABLES, EV_TABLES_SQL };
