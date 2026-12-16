/**
 * Every table of the guest app (specs/guest-app/guest-app.md §5), in one idempotent migration. No core column and
 * no foreign key: an order or a session must outlive a deleted reservation, and a deactivated plugin
 * keeps its rows (rule 22).
 */

const { internationalDigits } = require('./phoneDigits');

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
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    tokenHash       TEXT NOT NULL UNIQUE,
    propertyId      INTEGER NOT NULL,
    reservationId   INTEGER,
    mode            TEXT NOT NULL CHECK (mode IN ('stay', 'preArrival', 'visitor')),
    origin          TEXT NOT NULL CHECK (origin IN ('link', 'poster', 'lookup')),
    stayLinkId      INTEGER,
    createdAt       TEXT NOT NULL,
    lastSeenAt      TEXT NOT NULL,
    expiresAt       TEXT NOT NULL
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
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    sessionId     INTEGER,
    payment       TEXT NOT NULL CHECK (payment IN ('card', 'note', 'none')),
    status        TEXT NOT NULL CHECK (status IN ('awaiting_payment', 'confirmed', 'paid', 'delivered', 'expired', 'paid_conflict', 'abandoned')),
    linesJson     TEXT NOT NULL,
    total         REAL NOT NULL DEFAULT 0,
    deliverAt     TEXT,
    deliverMoved  INTEGER NOT NULL DEFAULT 0,
    fulfilment    TEXT NOT NULL DEFAULT 'delivery' CHECK (fulfilment IN ('delivery', 'pickup')),
    pickupPlace   TEXT,
    heldUntil     TEXT,
    paymentLinkId INTEGER,
    paymentUrl    TEXT,
    createdAt     TEXT NOT NULL,
    confirmedAt   TEXT,
    paidAt        TEXT,
    closedAt      TEXT,
    deliveredAt   TEXT,
    deliveredBy   INTEGER,
    deferredCents INTEGER NOT NULL DEFAULT 0,
    clientKey     TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_guest_orders_reservation ON guest_orders(reservationId);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_orders_client_key ON guest_orders(sessionId, clientKey) WHERE clientKey IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_guest_orders_held ON guest_orders(heldUntil);
  CREATE INDEX IF NOT EXISTS idx_guest_orders_status ON guest_orders(status, deliverAt);
`;

// specs/guest-app/guest-app-home-automation.md §5 — one row per lodging and block kind, in the order the guest sees them.
// specs/sas/arrival-sas-rework.md rules 31, 34 — « Régler ma note »: what a card link was minted for, so its paid effect settles exactly those lines.
const NOTE_PAYMENTS_SQL = `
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
`;

const HOME_BLOCKS_SQL = `
  CREATE TABLE IF NOT EXISTS guest_home_blocks (
    propertyId  INTEGER NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('outdoor', 'rooms', 'lights', 'rain', 'energy')),
    position    INTEGER NOT NULL,
    "on"        INTEGER NOT NULL DEFAULT 0,
    equipmentId TEXT,
    itemsJson   TEXT NOT NULL DEFAULT '[]',
    updatedAt   TEXT NOT NULL,
    PRIMARY KEY (propertyId, kind)
  );
`;

// specs/guest-app/guest-app-home-automation.md rule 29 — the « Réseau » block: SQLite cannot widen a CHECK, so the table is
// rebuilt with its rows (the runner wraps each migration in a transaction).
const HOME_BLOCKS_GRID_SQL = `
  CREATE TABLE guest_home_blocks_grid (
    propertyId  INTEGER NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('outdoor', 'rooms', 'lights', 'rain', 'energy', 'grid')),
    position    INTEGER NOT NULL,
    "on"        INTEGER NOT NULL DEFAULT 0,
    equipmentId TEXT,
    itemsJson   TEXT NOT NULL DEFAULT '[]',
    updatedAt   TEXT NOT NULL,
    PRIMARY KEY (propertyId, kind)
  );
  INSERT INTO guest_home_blocks_grid (propertyId, kind, position, "on", equipmentId, itemsJson, updatedAt)
    SELECT propertyId, kind, position, "on", equipmentId, itemsJson, updatedAt FROM guest_home_blocks;
  DROP TABLE guest_home_blocks;
  ALTER TABLE guest_home_blocks_grid RENAME TO guest_home_blocks;
`;

// specs/guest-app/guest-app-local-amenities.md §5 — the estate's shops, services and waste points; a new table, nothing existing is touched.
const PLACES_SQL = `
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
`;

// specs/guest-app/guest-app-arrival-time.md §5 — the guest's answer to « À quelle heure pensez-vous arriver ? » (it stores its `startDate`: moved dates void it)
// and the shifts of a bath session (rule 33: at most one hour from its first stored start, so two moves never add up).
const ARRIVAL_TIME_SQL = `
  CREATE TABLE IF NOT EXISTS guest_arrival_times (
    reservationId INTEGER PRIMARY KEY,
    startDate     TEXT NOT NULL,
    time          TEXT NOT NULL,
    answeredAt    TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS guest_bath_shifts (
    reservationId INTEGER NOT NULL,
    resourceId    INTEGER NOT NULL,
    date          TEXT NOT NULL,
    originalStart TEXT NOT NULL,
    currentStart  TEXT NOT NULL,
    PRIMARY KEY (reservationId, resourceId, date, originalStart)
  );
`;

// Rule 41 — the answer of a free or note change, kept under its `Idempotency-Key`: a retry after a lost answer gets the first result back.
const ARRIVAL_SAVES_SQL = `
  CREATE TABLE IF NOT EXISTS guest_arrival_saves (
    sessionId  INTEGER NOT NULL,
    clientKey  TEXT NOT NULL,
    answerJson TEXT NOT NULL,
    createdAt  TEXT NOT NULL,
    PRIMARY KEY (sessionId, clientKey)
  );
`;

// specs/guest-app/guest-app-arrival-signal.md §5 — the instant a guest told the staff they had arrived: one per stay, one per outside bath booking (a plugin's table, so no foreign key to it).
const ARRIVAL_SIGNALS_SQL = `
  CREATE TABLE IF NOT EXISTS guest_arrival_signals (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId     INTEGER UNIQUE REFERENCES reservations(id) ON DELETE CASCADE,
    resourceBookingId INTEGER UNIQUE,
    signalledAt       TEXT NOT NULL,
    createdAt         TEXT NOT NULL,
    CHECK ((reservationId IS NULL) <> (resourceBookingId IS NULL))
  );
`;

const TABLES = Object.freeze([
  'guest_app_lodgings', 'guest_app_items', 'guest_app_stock_counts', 'guest_app_service_hours', 'guest_app_service_exceptions',
  'guest_sessions', 'guest_stay_links', 'guest_booklet_pages', 'guest_booklet_placements', 'guest_booklet_blocks',
  'guest_booklet_versions', 'guest_media', 'guest_orders', 'guest_home_blocks', 'guest_app_places', 'guest_demo_links',
  'guest_arrival_times', 'guest_bath_shifts', 'guest_arrival_saves', 'guest_session_links', 'guest_app_bath_spaces', 'guest_app_subject_values',
  'guest_arrival_signals',
]);

// Rule 66 — where an order is collected: the arrival complement (taken before the arrival is marked) or the departure
// one. Every earlier order was collected at the departure or by card.
const addCollectAt = (db) => {
  if (db.prepare('PRAGMA table_info(guest_orders)').all().some((c) => c.name === 'collectAt')) return;
  db.exec("ALTER TABLE guest_orders ADD COLUMN collectAt TEXT NOT NULL DEFAULT 'departure' CHECK (collectAt IN ('arrival', 'departure'))");
};

// Rules 72, 87 — an order of a cancelled stay (or emptied at the arrival SAS) is `cancelled`; its amendments are its own
// history. The status CHECK cannot be altered in place, so the table is rebuilt in the migration's transaction, rows
// copied, indexes recreated. Idempotent: a table that already holds the new status is left alone.
const rebuildOrdersWithCancelled = (db) => {
  const stored = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'guest_orders'").get();
  if (!stored || String(stored.sql).includes("'cancelled'")) return;
  const columns = db.prepare('PRAGMA table_info(guest_orders)').all().map((c) => c.name);
  const copied = columns.join(', ');
  db.exec(`
    CREATE TABLE guest_orders_v3 (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL,
      sessionId     INTEGER,
      payment       TEXT NOT NULL CHECK (payment IN ('card', 'note', 'none')),
      status        TEXT NOT NULL CHECK (status IN ('awaiting_payment', 'confirmed', 'paid', 'delivered', 'expired', 'paid_conflict', 'abandoned', 'cancelled')),
      linesJson     TEXT NOT NULL,
      total         REAL NOT NULL DEFAULT 0,
      deliverAt     TEXT,
      deliverMoved  INTEGER NOT NULL DEFAULT 0,
      fulfilment    TEXT NOT NULL DEFAULT 'delivery' CHECK (fulfilment IN ('delivery', 'pickup')),
      pickupPlace   TEXT,
      heldUntil     TEXT,
      paymentLinkId INTEGER,
      paymentUrl    TEXT,
      createdAt     TEXT NOT NULL,
      confirmedAt   TEXT,
      paidAt        TEXT,
      closedAt      TEXT,
      deliveredAt   TEXT,
      deliveredBy   INTEGER,
      deferredCents INTEGER NOT NULL DEFAULT 0,
      clientKey     TEXT,
      collectAt     TEXT NOT NULL DEFAULT 'departure' CHECK (collectAt IN ('arrival', 'departure')),
      cancelledAt   TEXT,
      cancelReason  TEXT,
      amendmentsJson TEXT
    );
    INSERT INTO guest_orders_v3 (${copied}) SELECT ${copied} FROM guest_orders;
    DROP TABLE guest_orders;
    ALTER TABLE guest_orders_v3 RENAME TO guest_orders;
    CREATE INDEX IF NOT EXISTS idx_guest_orders_reservation ON guest_orders(reservationId);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_orders_client_key ON guest_orders(sessionId, clientKey) WHERE clientKey IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_guest_orders_held ON guest_orders(heldUntil);
    CREATE INDEX IF NOT EXISTS idx_guest_orders_status ON guest_orders(status, deliverAt);
  `);
};

// Rule 107 — « offert déjà en place à l'arrivée »: NULL follows the article's class (drinks: on), 1 / 0 is the operator's word.
const ORDER_REF_SOURCES = ['read_reservation_options', 'read_reservation_resources', 'read_reservation_custom_options'].map((table) => ({ table, column: 'orderRef' }));

const addOfferedInPlace = (db) => {
  if (db.prepare('PRAGMA table_info(guest_app_items)').all().some((c) => c.name === 'offeredInPlace')) return;
  db.exec('ALTER TABLE guest_app_items ADD COLUMN offeredInPlace INTEGER CHECK (offeredInPlace IN (0, 1))');
};

// specs/plugins/plugin-removal-resilience.md rule 22 — after an erase and a reinstall the id counter restarts above the orders the stays' lines still cite,
// and above the orders a card payment link still names (an unpaid order is cited by its link only, rule 108; loop t2 D2-2).
const keepOrderIdsCited = (db) => {
  const { highestCitedId, highestBasketRef, raiseCounter } = require('../sdk/citedIdCounterFloor');
  raiseCounter(db, 'guest_orders', Math.max(highestCitedId(db, 'order:', ORDER_REF_SOURCES), highestBasketRef(db, 'guestOrder')));
};

// specs/guest-app/guest-app-demo-mode.md §5 — the one demo link, and the demo session's two columns. The origin CHECK cannot be altered in place,
// so `guest_sessions` is rebuilt in the migration's transaction with its rows copied; a table that already allows `demo` is left alone.
const addDemoMode = (db) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS guest_demo_links (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      tokenEncrypted TEXT NOT NULL,
      tokenHash      TEXT NOT NULL UNIQUE,
      createdAt      TEXT NOT NULL,
      revokedAt      TEXT
    );
  `);
  const stored = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'guest_sessions'").get();
  if (!stored || String(stored.sql).includes("'demo'")) return;
  const copied = db.prepare('PRAGMA table_info(guest_sessions)').all().map((c) => c.name).join(', ');
  db.exec(`
    CREATE TABLE guest_sessions_v7 (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      tokenHash       TEXT NOT NULL UNIQUE,
      propertyId      INTEGER NOT NULL,
      reservationId   INTEGER,
      mode            TEXT NOT NULL CHECK (mode IN ('stay', 'preArrival', 'visitor')),
      origin          TEXT NOT NULL CHECK (origin IN ('link', 'poster', 'lookup', 'demo')),
      stayLinkId      INTEGER,
      createdAt       TEXT NOT NULL,
      lastSeenAt      TEXT NOT NULL,
      expiresAt       TEXT NOT NULL,
      demoLinkId      INTEGER,
      demoMoment      TEXT CHECK (demoMoment IN ('preArrival', 'stay', 'ended'))
    );
    INSERT INTO guest_sessions_v7 (${copied}) SELECT ${copied} FROM guest_sessions;
    DROP TABLE guest_sessions;
    ALTER TABLE guest_sessions_v7 RENAME TO guest_sessions;
    CREATE INDEX IF NOT EXISTS idx_guest_sessions_expiry ON guest_sessions(expiresAt);
  `);
};

// specs/guest-app/guest-app-bath-session-access.md §5 — « Mon bain »: the link of an outside booking, the bath space of an hourly resource, and the two tables whose
// NOT NULL / CHECK cannot be loosened in place. Both are rebuilt in the migration's transaction, every row copied, indexes recreated, the row count checked.
const BATH_SESSION_SQL = `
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
`;

const GUEST_ORDERS_V2 = (name) => `
  CREATE TABLE ${name} (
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
`;

const GUEST_SESSIONS_V2 = (name) => `
  CREATE TABLE ${name} (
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
    demoMoment        TEXT CHECK (demoMoment IN ('preArrival', 'stay', 'ended'))
  );
`;

/** Rebuilds `table` into `build(name)`'s shape in the caller's transaction: every old column copied by name, the id counter kept, the row count checked. */
function rebuild(db, table, build, indexes) {
  const stored = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (!stored || /resourceBookingId/.test(stored.sql)) return;
  const before = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const sequence = db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table);
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).join(', ');
  const next = `${table}_v10`;
  db.exec(build(next));
  db.exec(`INSERT INTO ${next} (${columns}) SELECT ${columns} FROM ${table}`);
  const after = db.prepare(`SELECT COUNT(*) AS n FROM ${next}`).get().n;
  if (after !== before) throw new Error(`${table} rebuild lost rows (${before} → ${after})`);
  db.exec(`DROP TABLE ${table}; ALTER TABLE ${next} RENAME TO ${table}; ${indexes}`);
  if (sequence) {
    const kept = db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table);
    db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table);
    db.prepare('INSERT INTO sqlite_sequence(name, seq) VALUES (?, ?)').run(table, Math.max(sequence.seq, kept ? kept.seq : 0));
  }
}

const addBathSession = (db) => {
  db.exec(BATH_SESSION_SQL);
  rebuild(db, 'guest_sessions', GUEST_SESSIONS_V2, 'CREATE INDEX IF NOT EXISTS idx_guest_sessions_expiry ON guest_sessions(expiresAt);');
  rebuild(db, 'guest_orders', GUEST_ORDERS_V2, `
    CREATE INDEX IF NOT EXISTS idx_guest_orders_reservation ON guest_orders(reservationId);
    CREATE INDEX IF NOT EXISTS idx_guest_orders_booking ON guest_orders(resourceBookingId);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_guest_orders_client_key ON guest_orders(sessionId, clientKey) WHERE clientKey IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_guest_orders_held ON guest_orders(heldUntil);
    CREATE INDEX IF NOT EXISTS idx_guest_orders_status ON guest_orders(status, deliverAt);
  `);
};

// specs/guest-app/guest-app-demo-mode.md §5 — a demo session on a « Mon bain » space: the resource it shows (`propertyId` is then NULL). A plain ADD COLUMN, idempotent.
const addDemoResource = (db) => {
  if (db.prepare('PRAGMA table_info(guest_sessions)').all().some((c) => c.name === 'demoResourceId')) return;
  db.exec('ALTER TABLE guest_sessions ADD COLUMN demoResourceId INTEGER');
};

// specs/guest-app/guest-app-studio-subject-interface.md rules 24-25, §5 — one row per `(type, instanceId)` with the Studio's values as one JSON object keyed by
// field. The lodging and bath columns are COPIED as they are (`INSERT OR IGNORE`: idempotent, a row already written by the new store is never overwritten); the old
// columns stay, no longer read, and are dropped one release later. `lodgingCode` and `bookletSeededAt` are not Studio values and stay where they are.
const SUBJECT_VALUES_SQL = `
  CREATE TABLE IF NOT EXISTS guest_app_subject_values (
    type       TEXT NOT NULL,
    instanceId TEXT NOT NULL,
    valuesJson TEXT NOT NULL,
    updatedAt  TEXT,
    PRIMARY KEY (type, instanceId)
  );
`;

const parseJson = (text) => {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
};

/** The copy of rule 25, exported so a suite can run it again on a database it filled by hand. */
function copyLegacyValues(db) {
  const insert = db.prepare('INSERT OR IGNORE INTO guest_app_subject_values (type, instanceId, valuesJson, updatedAt) VALUES (?, ?, ?, ?)');
  const tableExists = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  if (tableExists('guest_app_lodgings')) {
    db.prepare('SELECT * FROM guest_app_lodgings').all().forEach((row) => {
      insert.run('lodging', String(row.propertyId), JSON.stringify({
        enabled: Boolean(row.enabled),
        heroMediaId: row.heroMediaId || null,
        modules: parseJson(row.modulesJson),
        wifi: {
          available: Boolean(row.wifiAvailable), network: row.wifiNetwork || '', passwordEncrypted: row.wifiPasswordEncrypted || null, note: row.wifiNote || '',
        },
        contacts: parseJson(row.contactsJson) || [],
      }), null);
    });
  }
  if (tableExists('guest_app_bath_spaces')) {
    db.prepare('SELECT * FROM guest_app_bath_spaces').all().forEach((row) => {
      insert.run('bath', String(row.resourceId), JSON.stringify({
        enabled: Boolean(row.enabled),
        heroMediaId: row.heroMediaId || null,
        modules: parseJson(row.modulesJson),
        contacts: parseJson(row.contactsJson) || [],
        giftUrl: row.giftUrl || null,
        bookUrl: row.bookUrl || null,
      }), row.updatedAt || null);
    });
  }
}

// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 16-17 — the estate's contacts and destination move to the core settings (Réglages › Établissement).
// A one-shot copy that fills an EMPTY target only (what the operator typed in Réglages first is never overwritten); nothing is deleted, the old keys stay unread.
const CONTACT_FIELDS = Object.freeze(['name', 'role', 'phone', 'whatsapp', 'email']);
const MAX_SHARED_CONTACTS = 20;
const textOf = (value) => (typeof value === 'string' ? value.trim() : '');
// A phone typed as a number in the Studio is the same phone as text; any other non-text value is not a value.
const fieldText = (value) => (typeof value === 'number' && Number.isFinite(value) ? String(value) : value);
// Rule 20 — « 06 12 », « +33 6 12 » and « 0033 6 12 » are one number: a French number is compared by its international digits (phoneDigits.internationalDigits).
const phoneKey = internationalDigits;
const contactKey = (c) => `${c.name.toLowerCase()}|${phoneKey(c.phone)}`;

/**
 * Rule 20 — one stored row through the core's own rule for the Réglages list (`validateGuestContacts`): a refused field is emptied, a row whose name is
 * refused is dropped. → the cleaned row (or null) and how many fields were emptied.
 */
function cleanedContact(row, validate) {
  const source = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
  const typed = Object.fromEntries(CONTACT_FIELDS.map((field) => [field, fieldText(source[field])]));
  const { contacts: [clean], errors } = validate([typed]);
  const refused = CONTACT_FIELDS.filter((field) => errors[`guestContacts.0.${field}`]);
  if (!clean.name || refused.includes('name')) return { contact: null, refused: 0, dropped: Boolean(clean.name) };
  refused.forEach((field) => { clean[field] = ''; });
  return { contact: clean, refused: refused.length, dropped: false };
}

/**
 * The union of the lodgings' then the baths' contacts, in display order, a duplicate (same name, same French-normalised phone) collapsed into the first.
 * `stats` (optional) receives `emptied` (fields refused by the core rule and emptied) and `dropped` (rows refused for their name).
 */
function unionOfContacts(db, stats = {}) {
  const validate = require('../sdk').coreModule('settingsValidation').validateGuestContacts;
  Object.assign(stats, { emptied: 0, dropped: 0 });
  const tableExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
  if (!tableExists.get('guest_app_subject_values')) return [];
  const values = (type) => new Map(db.prepare('SELECT instanceId, valuesJson FROM guest_app_subject_values WHERE type = ?').all(type).map((r) => [String(r.instanceId), parseJson(r.valuesJson) || {}]));
  const places = [];
  if (tableExists.get('properties')) {
    const lodgings = values('lodging');
    db.prepare('SELECT id FROM read_properties ORDER BY name').all().forEach((p) => places.push(lodgings.get(String(p.id))));
  }
  if (tableExists.get('resources')) {
    const baths = values('bath');
    db.prepare("SELECT id FROM read_resources WHERE priceType = 'per_hour' ORDER BY name, id").all().forEach((r) => places.push(baths.get(String(r.id))));
  }
  const merged = new Map();
  places.filter(Boolean).forEach((place) => (Array.isArray(place.contacts) ? place.contacts : []).forEach((row) => {
    const { contact, refused, dropped } = cleanedContact(row, validate);
    stats.emptied += refused;
    if (dropped) stats.dropped += 1;
    if (!contact) return;
    const key = contactKey(contact);
    const first = merged.get(key);
    if (!first) { merged.set(key, contact); return; }
    CONTACT_FIELDS.forEach((field) => { if (!first[field]) first[field] = contact[field]; });
  }));
  return [...merged.values()];
}

function shareEstateFacts(db, log = (line) => console.log(line)) {
  const sdk = require('../sdk');
  const { parsePosition, positionText } = require('./places');
  const columns = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  if (!['guestContactsJson', 'arrivalName', 'arrivalGooglePlaceId', 'companyPosition'].every((c) => columns.includes(c))) {
    throw new Error('establishment_shared_facts_v1: the core settings columns are missing, the copy runs again at the next start');
  }
  const core = sdk.coreModule('settingsModel').create(db);
  const current = core.read();
  const patch = {};
  const note = (line) => log(`[migration:establishment_shared_facts_v1] ${line}`);

  if (core.guestContacts().length === 0) {
    const stats = {};
    const all = unionOfContacts(db, stats);
    if (stats.emptied || stats.dropped) note(`${stats.emptied} contact field(s) refused by the Réglages rules were left empty, ${stats.dropped} contact(s) without a usable name were not copied`);
    if (all.length) {
      patch.guestContactsJson = JSON.stringify(all.slice(0, MAX_SHARED_CONTACTS));
      if (all.length > MAX_SHARED_CONTACTS) note(`${all.length - MAX_SHARED_CONTACTS} contact(s) beyond ${MAX_SHARED_CONTACTS} not copied: ${all.slice(MAX_SHARED_CONTACTS).map((c) => c.name).join(', ')}`);
    }
  }

  const hasPluginSettings = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'plugin_settings'").get());
  const own = hasPluginSettings
    ? Object.fromEntries(db.prepare("SELECT key, value FROM plugin_settings WHERE plugin_id = 'guest-app'").all().map((r) => [r.key, textOf(r.value)]))
    : {};
  if (!textOf(current.arrivalName) && own.arrivalName) patch.arrivalName = own.arrivalName;
  if (!textOf(current.arrivalGooglePlaceId) && own.arrivalGooglePlaceId) patch.arrivalGooglePlaceId = own.arrivalGooglePlaceId;

  const arrival = parsePosition(own.arrivalPosition || '');
  if (arrival) {
    const house = parsePosition(textOf(current.companyPosition));
    const same = house && house.lat === arrival.lat && house.lng === arrival.lng;
    if (!same) {
      patch.companyPosition = positionText(arrival);
      if (house) note(`the GPS position « ${textOf(current.companyPosition)} » is replaced by the arrival point « ${patch.companyPosition} »`);
    }
  }

  if (Object.keys(patch).length) {
    core.upsert(patch);
    note(`copied: ${Object.keys(patch).join(', ')}`);
  }
}

const MIGRATIONS = Object.freeze([
  { name: 'guest_app_tables_v1', up: (db) => db.exec(TABLES_SQL) },
  { name: 'guest_home_blocks_v1', up: (db) => db.exec(HOME_BLOCKS_SQL) },
  { name: 'guest_note_payments_v1', up: (db) => db.exec(NOTE_PAYMENTS_SQL) },
  { name: 'guest_home_blocks_grid_v1', up: (db) => db.exec(HOME_BLOCKS_GRID_SQL) },
  { name: 'guest_app_orders_collect_at_v2', up: addCollectAt },
  { name: 'guest_app_orders_status_v3', up: rebuildOrdersWithCancelled },
  { name: 'guest_app_items_offered_in_place_v4', up: addOfferedInPlace },
  { name: 'guest_orders_counter_floor_v5', up: keepOrderIdsCited },
  { name: 'guest_app_places_v6', up: (db) => db.exec(PLACES_SQL) },
  { name: 'guest_app_demo_mode_v7', up: addDemoMode },
  { name: 'guest_arrival_times_v8', up: (db) => db.exec(ARRIVAL_TIME_SQL) },
  { name: 'guest_arrival_saves_v9', up: (db) => db.exec(ARRIVAL_SAVES_SQL) },
  { name: 'guest_bath_session_v10', up: addBathSession },
  { name: 'guest_demo_bath_v11', up: addDemoResource },
  { name: 'guest_app_subject_values_v12', up: (db) => { db.exec(SUBJECT_VALUES_SQL); copyLegacyValues(db); } },
  { name: 'establishment_shared_facts_v1', up: (db) => shareEstateFacts(db) },
  { name: 'guest_arrival_signals_v2', up: (db) => db.exec(ARRIVAL_SIGNALS_SQL) },
]);

module.exports = {
  MIGRATIONS, TABLES, SUBJECT_VALUES_SQL, copyLegacyValues, shareEstateFacts, unionOfContacts,
};
