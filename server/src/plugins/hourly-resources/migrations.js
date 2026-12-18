/**
 * The `hourly-resources` plugin's migrations (specs/plugins/plugins-phase-3c-hourly-resources.md rules 7, 16,
 * 25 and §5).
 *
 * `resource_bookings` left the core baseline: on an existing database it is already there and
 * `CREATE TABLE IF NOT EXISTS` keeps every row; on a new one it appears at install.
 *
 * The evening supplements the arrival SAS wrote before this phase are custom lines like any other.
 * They are tagged with the plugin's key, so the dialog stops taking them for its own and a re-commit
 * replaces them instead of keeping a copy.
 */

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const hasColumn = (db, table, column) => hasTable(db, table)
  && db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

const { roundMoneyOrZero } = require('../sdk').coreModule('money');
const { namesOf } = require('./clientNames');

const SUPPLEMENT_SUFFIX = ' — supplément soirée';

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resourceId INTEGER NOT NULL,
      reservationId INTEGER,
      clientId INTEGER,
      clientName TEXT,
      clientPhone TEXT,
      propertyId INTEGER,
      date TEXT NOT NULL,
      startTime TEXT NOT NULL,
      endTime TEXT NOT NULL,
      notes TEXT DEFAULT '',
      totalPrice REAL DEFAULT 0,
      paid INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT (datetime('now')),
      updatedAt TEXT DEFAULT (datetime('now')),
      people INTEGER,
      FOREIGN KEY (resourceId) REFERENCES resources(id) ON DELETE CASCADE,
      FOREIGN KEY (reservationId) REFERENCES reservations(id) ON DELETE SET NULL,
      FOREIGN KEY (clientId) REFERENCES clients(id) ON DELETE SET NULL,
      FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_date ON resource_bookings(date);
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_propertyId ON resource_bookings(propertyId);
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_reservationId ON resource_bookings(reservationId);
    CREATE INDEX IF NOT EXISTS idx_resource_bookings_resourceId ON resource_bookings(resourceId);
  `);
  // The unique slot index is skipped on a legacy table that already holds duplicates: db hygiene
  // reports them, and refusing the install would lock the operator out of the plugin.
  try {
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uniq_resource_bookings_slot ON resource_bookings(resourceId, date, startTime, endTime)');
  } catch { /* duplicates already stored */ }
}

// A SAS-made custom line named after a `per_hour` resource the stay carries is that resource's
// supplement. One stay, one line per resource: anything else stays an ordinary custom line.
function tagEveningSupplements(db) {
  if (!hasColumn(db, 'reservation_custom_options', 'sasLineKey')) return;
  const rows = db.prepare(`
    SELECT rco.id, rr.resourceId
      FROM read_reservation_custom_options rco
      JOIN read_reservation_resources rr ON rr.reservationId = rco.reservationId
      JOIN read_resources r ON r.id = rr.resourceId AND r.priceType = 'per_hour'
     WHERE COALESCE(rco.sasArrivalOrigin, 0) = 1
       AND rco.sasLineKey IS NULL
       AND rco.description = r.name || ?
  `).all(SUPPLEMENT_SUFFIX);
  const tag = db.prepare('UPDATE reservation_custom_options SET sasLineKey = ? WHERE id = ?');
  rows.forEach((row) => tag.run(`hourly-resources:evening:${row.resourceId}`, row.id));
}

// Rule 17 — what an erasure empties besides the table: the slot settings of the resources and the
// sessions of the stays. The free minutes stay (they are a price), and so do the sessions of a stay
// whose line explains its amount by them — every line is kept, so every session is kept with it.
// One list for the reset and for the warning that announces it: nothing is erased unannounced.
const HOURLY_COLUMN_RESETS = [
  ['isComplex', '0'], ['showsPlanningCard', '0'], ['hourlyEveningStart', 'NULL'], ['hourlyEveningRate', '0'],
  ['hourlyExternalDayRate', '0'], ['hourlyExternalEveningRate', '0'], ['hourlyDegressiveTiers', "'[]'"],
  ['hourlyNextDayRate', 'NULL'], ['hourlyNextEveningRate', 'NULL'], ['hourlyExternalNextDayRate', 'NULL'], ['hourlyExternalNextEveningRate', 'NULL'], ['heatUpMinutes', '0'],
  ['hourlyExternalWeekendDayRate', 'NULL'], ['hourlyExternalWeekendEveningRate', 'NULL'], ['hourlyExternalWeekendNextDayRate', 'NULL'], ['hourlyExternalWeekendNextEveningRate', 'NULL'],
  ['heatRetentionMinutes', '0'], ['turnoverMinutes', '0'], ['bookingHorizonMonths', '3'], ['bookingNoticeHours', '0'],
  ['equipmentArticleRef', 'NULL'], ['equipmentIncludedExternal', '0'],
];

function presentResets(db) {
  if (!hasTable(db, 'resources')) return [];
  const columns = new Set(db.prepare('PRAGMA table_info(resources)').all().map((c) => c.name));
  return HOURLY_COLUMN_RESETS.filter(([column]) => columns.has(column));
}

function resetHourlyColumns(db) {
  const sets = presentResets(db).map(([column, value]) => `${column} = ${value}`);
  if (sets.length > 0) db.exec(`UPDATE resources SET ${sets.join(', ')}`);
}

// The resources the reset would change: one setting at least away from its reset value.
function countHourlySettings(db) {
  const differs = presentResets(db).map(([column, value]) => (value === 'NULL' ? `${column} IS NOT NULL` : `COALESCE(${column}, ${value}) != ${value}`));
  if (differs.length === 0) return 0;
  return db.prepare(`SELECT COUNT(*) AS n FROM read_resources WHERE ${differs.join(' OR ')}`).get().n;
}

// specs/resources/resource-booking-pricing-and-invoicing.md §5 — offered time, the payment (the fiches' tender lines), the arrival,
// the billing address of a guest with no client record, and the Qonto invoice with its attachment. Every column is
// nullable or defaulted: an existing booking keeps its price (`offeredMinutes = 0`).
const BOOKING_COLUMNS_V2 = [
  ['offeredMinutes', 'INTEGER NOT NULL DEFAULT 0'],
  ['paymentTenders', 'TEXT'],
  ['paidAt', 'TEXT'],
  ['paymentRecordedAt', 'TEXT'],
  ['arrivedAt', 'TEXT'],
  ['billingStreet', 'TEXT'],
  ['billingPostcode', 'TEXT'],
  ['billingCity', 'TEXT'],
  ['billingCountry', 'TEXT'],
  ['qontoClientId', 'TEXT'],
  ['qontoInvoiceId', 'TEXT'],
  ['invoiceNumber', 'TEXT'],
  ['invoiceIssuedAt', 'TEXT'],
  ['invoiceVatRate', 'REAL'],
  ['invoiceTotal', 'REAL'],
  ['invoiceMarkedPaid', 'INTEGER NOT NULL DEFAULT 0'],
  ['invoiceCancelledAt', 'TEXT'],
  ['attachmentState', 'TEXT'],
  ['attachmentTransactionId', 'TEXT'],
  ['attachmentId', 'TEXT'],
  ['attachmentAttempts', 'INTEGER NOT NULL DEFAULT 0'],
  ['attachmentLastError', 'TEXT'],
];

// specs/accounting/online-sale-invoices.md §5 — the state of an invoice issued at payment: `pending` (retried hourly), `failed` (refused, not retried).
// They sit with the invoice columns above: every place that creates the table for the invoice reads them.
const AUTO_INVOICE_COLUMNS = [['invoiceAutoState', 'TEXT'], ['invoiceAutoError', 'TEXT']];

// A booking ticked « Payé » before this spec keeps its tick: it gets a payment day (its last change) and no method.
// `paymentRecordedAt` stays empty, so it never reaches the journal (A4).
function bookingsV2(db) {
  if (!hasTable(db, 'resource_bookings')) return;
  [...BOOKING_COLUMNS_V2, ...AUTO_INVOICE_COLUMNS].forEach(([column, type]) => {
    if (!hasColumn(db, 'resource_bookings', column)) db.exec(`ALTER TABLE resource_bookings ADD COLUMN ${column} ${type}`);
  });
  if (!hasColumn(db, 'resource_bookings', 'paid')) return;
  const when = ['updatedAt', 'createdAt'].filter((c) => hasColumn(db, 'resource_bookings', c));
  const day = when.length ? `date(COALESCE(${when.join(', ')}, 'now'))` : "date('now')";
  db.exec(`UPDATE resource_bookings SET paidAt = ${day} WHERE paid = 1 AND paidAt IS NULL`);
}

// specs/resources/resource-booking-pricing-and-invoicing.md rules 34-36 — the VAT rate is frozen with the payment (`paidVatRate`,
// NULL = not subject), and an invoice whose « marquer payée » Qonto did not take is retried (`invoiceMarkPending`).
// A booking paid before this migration gets the rate in force now — the rate its sale was journaled with until then;
// an invoiced one keeps the rate its invoice states.
const BOOKING_COLUMNS_V3 = [
  ['paidVatRate', 'REAL'],
  ['invoiceMarkPending', 'INTEGER NOT NULL DEFAULT 0'],
];

function bookingsV3(db, rateOf) {
  if (!hasTable(db, 'resource_bookings')) return;
  BOOKING_COLUMNS_V3.forEach(([column, type]) => {
    if (!hasColumn(db, 'resource_bookings', column)) db.exec(`ALTER TABLE resource_bookings ADD COLUMN ${column} ${type}`);
  });
  const rows = db.prepare('SELECT id, reservationId, date, invoiceVatRate, qontoInvoiceId FROM resource_bookings WHERE paidAt IS NOT NULL').all();
  const freeze = db.prepare('UPDATE resource_bookings SET paidVatRate = ? WHERE id = ?');
  rows.forEach((row) => {
    const rate = row.qontoInvoiceId && row.invoiceVatRate !== null ? row.invoiceVatRate : rateOf(db, row);
    freeze.run(rate === undefined ? null : rate, row.id);
  });
}

// specs/resources/resource-booking-pricing-and-invoicing.md rule 50 — the identity (name and billing address) a booking's Qonto
// client was created with: a later invoice reuses that client only for the same identity. NULL on a booking invoiced
// before: its Qonto client is not reused, the next invoice creates one with what the record holds.
const BOOKING_COLUMNS_V4 = [
  ['qontoClientIdentity', 'TEXT'],
];

function bookingsV4(db) {
  if (!hasTable(db, 'resource_bookings')) return;
  BOOKING_COLUMNS_V4.forEach(([column, type]) => {
    if (!hasColumn(db, 'resource_bookings', column)) db.exec(`ALTER TABLE resource_bookings ADD COLUMN ${column} ${type}`);
  });
}

// specs/pricing/pricing-components.md §3 rule 24 (E4): NULL marks a booking priced before the one hourly grid — its free hour stays valued on the
// band it falls in, as stored; 1 marks a booking priced since (the free hour is worth the day rate).
// `engineRated` (rule 29 of the week-weekend spec, migration v14) rides with it: a database built step by step by a suite gets both columns, a production one gets the second at v14.
const BOOKING_COLUMNS_V5 = [
  ['freeHourAtDayRate', 'INTEGER'],
  ['engineRated', 'INTEGER'],
];

function bookingsV5(db) {
  if (!hasTable(db, 'resource_bookings')) return;
  BOOKING_COLUMNS_V5.forEach(([column, type]) => {
    if (!hasColumn(db, 'resource_bookings', column)) db.exec(`ALTER TABLE resource_bookings ADD COLUMN ${column} ${type}`);
  });
}

// the outside-visit spec (outside-booking-sas) rules 27, 34: the sale document an outside visit belongs to, and the no-show mark.
const BOOKING_COLUMNS_V6 = [
  ['saleRef', 'TEXT'],
  ['noShowAt', 'TEXT'],
];

function bookingsV6(db) {
  if (!hasTable(db, 'resource_bookings')) return;
  BOOKING_COLUMNS_V6.forEach(([column, type]) => {
    if (!hasColumn(db, 'resource_bookings', column)) db.exec(`ALTER TABLE resource_bookings ADD COLUMN ${column} ${type}`);
  });
}

// specs/site/site-outside-resource-booking.md rule 26 — the people declared at booking, for information. NULL for every existing row.
function bookingsV7(db) {
  if (!hasTable(db, 'resource_bookings')) return;
  if (!hasColumn(db, 'resource_bookings', 'people')) db.exec('ALTER TABLE resource_bookings ADD COLUMN people INTEGER');
}

// specs/site/site-outside-resource-booking.md rule 12 — a session ordered on the website, held while it is paid. Nothing to carry: the table starts empty.
const createSessionOrdersTable = (db) => db.exec(require('./sessionOrdersModel').CREATE_SQL);

// specs/gift-vouchers/gift-voucher-campaigns.md rule 29 — the slot held while a remainder is being paid. Nothing to carry: the table starts empty.
const createHoldsTable = (db) => db.exec(require('./holdsModel').CREATE_SQL);
// Rule 36 — the elements a prepaid instrument paid that the client did not take.
const createLineMarksTable = (db) => db.exec(require('./lineMarksModel').CREATE_SQL);
// specs/resources/resource-ignition-and-session-push.md §5 — which ignition / session-start pushes have left.
const createPushLogTable = (db) => db.exec(require('./pushLogModel').CREATE_SQL);

// specs/resources/hourly-extra-hour-rates.md rules 1, 7 — the price of the following hours, per audience and band (NULL = same as the first hour). The percent
// table (`hourlyDegressiveTiers`) is withdrawn: a resource that had one gets the rate its 2nd hour was worth, rounded to the cent; the later
// rows are dropped. The column stays in the table, unread.
const NEXT_RATE_COLUMNS = ['hourlyNextDayRate', 'hourlyNextEveningRate', 'hourlyExternalNextDayRate', 'hourlyExternalNextEveningRate'];

const secondHourPercent = (stored) => {
  let tiers;
  try { tiers = JSON.parse(stored); } catch { return null; }
  if (!Array.isArray(tiers) || tiers.length === 0) return null;
  const second = tiers.find((t) => Number(t && t.fromHour) === 2);
  const percent = second ? Number(second.percent) : 0;
  return Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
};

function nextHourRates(db) {
  if (!hasTable(db, 'resources')) return;
  NEXT_RATE_COLUMNS.forEach((column) => {
    if (!hasColumn(db, 'resources', column)) db.exec(`ALTER TABLE resources ADD COLUMN ${column} REAL`);
  });
  if (!hasColumn(db, 'resources', 'hourlyDegressiveTiers')) return;
  const rows = db.prepare("SELECT * FROM read_resources WHERE hourlyDegressiveTiers IS NOT NULL AND hourlyDegressiveTiers NOT IN ('', '[]')").all();
  const write = db.prepare(`UPDATE resources SET ${NEXT_RATE_COLUMNS.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`);
  let converted = 0;
  rows.forEach((row) => {
    const percent = secondHourPercent(row.hourlyDegressiveTiers);
    if (percent === null) return;
    const dayRate = Number(row.price) || 0;
    const guestEvening = Number(row.hourlyEveningRate) || 0;
    const guestEveningRate = guestEvening > 0 ? guestEvening : dayRate;
    const externalDay = Number(row.hourlyExternalDayRate) > 0 ? Number(row.hourlyExternalDayRate) : dayRate;
    const externalEvening = Number(row.hourlyExternalEveningRate) > 0 ? Number(row.hourlyExternalEveningRate) : (guestEvening > 0 ? guestEvening : externalDay);
    const discounted = (rate) => roundMoneyOrZero((rate * (100 - percent)) / 100);
    write.run({
      id: row.id,
      hourlyNextDayRate: discounted(dayRate),
      hourlyNextEveningRate: discounted(guestEveningRate),
      hourlyExternalNextDayRate: discounted(externalDay),
      hourlyExternalNextEveningRate: discounted(externalEvening),
    });
    converted += 1;
  });
  if (converted > 0) {
    console.log(`[hourly-resources] ${converted} resource(s): the percent table became following-hours rates (rate of the 2nd hour); rows from the 3rd hour on dropped.`);
  }
}

// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 4 — every price of an hourly resource explicit, so nothing changes on the day of the update: each empty
// following-hours rate takes its first-hour rate, each outside first-hour rate at 0 takes the guests' rate it used to fall back to (a resource sold outside only: one that is not keeps its week columns, the guests' live rate
// serving a lodging with no stay as before), the weekend grid copies the week grid wherever the week grid is set and the weekend value is empty (every hourly resource of the planning, a captured weekend value never overwritten), and a per-lodging price (withdrawn for an hourly resource of the planning — one with no planning card keeps its prices) is dropped — the log names the lodging and the price.
const WEEKEND_COLUMNS = ['hourlyExternalWeekendDayRate', 'hourlyExternalWeekendEveningRate', 'hourlyExternalWeekendNextDayRate', 'hourlyExternalWeekendNextEveningRate'];

function explicitHourlyRates(db) {
  if (!hasTable(db, 'resources') || !hasColumn(db, 'resources', 'priceType') || !hasColumn(db, 'resources', 'showsPlanningCard')) return;
  [...NEXT_RATE_COLUMNS, ...WEEKEND_COLUMNS].forEach((column) => {
    if (!hasColumn(db, 'resources', column)) db.exec(`ALTER TABLE resources ADD COLUMN ${column} REAL`);
  });
  const rows = db.prepare("SELECT * FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1").all();
  const writeGuests = db.prepare('UPDATE resources SET hourlyNextDayRate = @nd, hourlyNextEveningRate = @ne WHERE id = @id');
  const writeOutside = db.prepare(`UPDATE resources SET hourlyExternalDayRate = @xd, hourlyExternalEveningRate = @xe, hourlyExternalNextDayRate = @xnd, hourlyExternalNextEveningRate = @xne,
    hourlyExternalWeekendDayRate = @wd, hourlyExternalWeekendEveningRate = @we, hourlyExternalWeekendNextDayRate = @wnd, hourlyExternalWeekendNextEveningRate = @wne WHERE id = @id`);
  const present = (value) => value !== null && value !== undefined && value !== '';
  rows.forEach((row) => {
    const day = Number(row.price) || 0;
    const evening = Number(row.hourlyEveningRate) || 0;
    const guestEvening = evening > 0 ? evening : day;
    writeGuests.run({
      id: row.id,
      nd: present(row.hourlyNextDayRate) ? Number(row.hourlyNextDayRate) : day,
      ne: present(row.hourlyNextEveningRate) ? Number(row.hourlyNextEveningRate) : guestEvening,
    });
    // Only a resource sold outside has its empty or 0 outside first hours filled from the guests' rate (K9): one that is not keeps its week columns as they are, the guests' live rate serving
    // a lodging with no stay as before. The weekend columns copy the week ones wherever those are set, for every hourly resource of the planning, and a captured weekend value is never overwritten.
    const soldOutside = Number(row.sellableExternally) === 1;
    const storedDay = Number(row.hourlyExternalDayRate) || 0;
    const storedEvening = Number(row.hourlyExternalEveningRate) || 0;
    const xd = soldOutside && !(storedDay > 0) ? day : storedDay;
    const xe = soldOutside && !(storedEvening > 0) ? (evening > 0 ? evening : xd) : storedEvening;
    const following = (value, firstHour) => (present(value) ? Number(value) : (soldOutside ? firstHour : null));
    const xnd = following(row.hourlyExternalNextDayRate, xd);
    const xne = following(row.hourlyExternalNextEveningRate, xe);
    const weekendFrom = (value, weekValue) => (present(value) ? Number(value) : weekValue);
    writeOutside.run({
      id: row.id,
      xd,
      xe,
      xnd,
      xne,
      wd: weekendFrom(row.hourlyExternalWeekendDayRate, xd > 0 ? xd : null),
      we: weekendFrom(row.hourlyExternalWeekendEveningRate, xe > 0 ? xe : null),
      wnd: weekendFrom(row.hourlyExternalWeekendNextDayRate, xnd),
      wne: weekendFrom(row.hourlyExternalWeekendNextEveningRate, xne),
    });
  });
  if (!hasTable(db, 'property_resource_prices') || !hasTable(db, 'properties')) return;
  const dropped = db.prepare(`SELECT prp.propertyId, prp.resourceId, prp.price, p.name AS propertyName, r.name AS resourceName FROM read_property_resource_prices prp
    JOIN read_resources r ON r.id = prp.resourceId JOIN read_properties p ON p.id = prp.propertyId WHERE r.priceType = 'per_hour' AND r.showsPlanningCard = 1 AND prp.price IS NOT NULL`).all();
  dropped.forEach((line) => {
    console.log(`[hourly-resources] lodging "${line.propertyName}" (#${line.propertyId}): its price ${line.price} € on "${line.resourceName}" (#${line.resourceId}) is dropped — the resource's own grid applies.`);
  });
  db.exec("UPDATE property_resource_prices SET price = NULL WHERE price IS NOT NULL AND resourceId IN (SELECT id FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1)");
}

// specs/resources/hourly-weekend-window.md rules 1, 6, 8, 10 — the weekend of an hourly resource becomes a setting, and nothing changes on the day of the update: each hourly resource gets the
// window that reproduces what the code used to say (Friday from its evening switch to the end of Sunday, holidays on; no evening switch → Saturday and Sunday), every booking and every order
// still waiting for its payment takes that same window as the one it was sold with. Only what is empty is filled, so a second run changes nothing.
function weekendWindowMigration(db) {
  if (!hasTable(db, 'resources')) return;
  const { legacyWindow } = require('./weekendWindow');
  if (!hasColumn(db, 'resources', 'hourlyWeekendWindow')) db.exec('ALTER TABLE resources ADD COLUMN hourlyWeekendWindow TEXT');
  if (hasTable(db, 'resource_bookings') && !hasColumn(db, 'resource_bookings', 'weekendWindow')) db.exec('ALTER TABLE resource_bookings ADD COLUMN weekendWindow TEXT');
  if (hasTable(db, 'resource_session_orders') && !hasColumn(db, 'resource_session_orders', 'weekendWindow')) db.exec('ALTER TABLE resource_session_orders ADD COLUMN weekendWindow TEXT');
  if (!hasColumn(db, 'resources', 'priceType') || !hasColumn(db, 'resources', 'showsPlanningCard')) return;
  const hourly = db.prepare("SELECT * FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1").all();
  const setResource = db.prepare('UPDATE resources SET hourlyWeekendWindow = ? WHERE id = ?');
  const setBookings = hasTable(db, 'resource_bookings') ? db.prepare('UPDATE resource_bookings SET weekendWindow = ? WHERE resourceId = ? AND weekendWindow IS NULL') : null;
  const setOrders = hasTable(db, 'resource_session_orders') ? db.prepare('UPDATE resource_session_orders SET weekendWindow = ? WHERE resourceId = ? AND weekendWindow IS NULL') : null;
  hourly.forEach((row) => {
    const legacy = JSON.stringify(legacyWindow(row.hourlyEveningStart));
    if (!row.hourlyWeekendWindow) setResource.run(legacy, row.id);
    // A row already carrying a window of its own (a second run, a window set meanwhile) is never rewritten: the snapshot of a booking is the window in force, not necessarily the legacy one.
    const current = row.hourlyWeekendWindow || legacy;
    if (setBookings) setBookings.run(current, row.id);
    if (setOrders) setOrders.run(current, row.id);
  });
}

/** @param {(db, row: { reservationId, date }) => number|null} rateOf the rate in force for a booking (rule 5) */
// specs/plugins/plugin-removal-resilience.md rule 22 — after an erase and a reinstall the id counter restarts above the visits the sales still cite.
function keepBookingIdsCited(db) {
  const { highestCitedId, raiseCounter } = require('../sdk/citedIdCounterFloor');
  raiseCounter(db, 'resource_bookings', highestCitedId(db, 'resource-booking:', [{ table: 'standalone_sales', column: 'originRef' }]));
}

// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 29 — the fact that decides a booking's price path: 1 marks an outside session made or moved on the engine path (real date and
// period, any start and duration); NULL is every row of before, which keeps the figure and the way it was priced.
const bookingsEngineRated = (db) => {
  if (hasTable(db, 'resource_bookings') && !hasColumn(db, 'resource_bookings', 'engineRated')) db.exec('ALTER TABLE resource_bookings ADD COLUMN engineRated INTEGER');
};

// specs/resources/resource-ignition-task.md rule 8 — the « Démarrer » tick of an outside booking: when it was ticked, NULL = not done.
const bookingsIgnitionDone = (db) => {
  if (hasTable(db, 'resource_bookings') && !hasColumn(db, 'resource_bookings', 'ignitionDoneAt')) db.exec('ALTER TABLE resource_bookings ADD COLUMN ignitionDoneAt TEXT');
};

// specs/resources/per-person-equipment.md rule 16 — a voucher fixes the people of its session. 0 for every existing row.
const bookingsPeopleLocked = (db) => {
  if (hasTable(db, 'resource_bookings') && !hasColumn(db, 'resource_bookings', 'peopleLocked')) db.exec('ALTER TABLE resource_bookings ADD COLUMN peopleLocked INTEGER NOT NULL DEFAULT 0');
};

// specs/emails/outside-stay-email-log.md rule 19 — the language of the page a session was ordered on, so its confirmation leaves in it, also when the payment arrives later or the operator sends it
// again. `fr` for every existing order: their mail has already left.
const sessionOrdersLanguage = (db) => {
  if (hasTable(db, 'resource_session_orders') && !hasColumn(db, 'resource_session_orders', 'language')) {
    db.exec("ALTER TABLE resource_session_orders ADD COLUMN language TEXT NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'en'))");
  }
};

// specs/site/promo-codes.md §5 — the promo code a session ordered on the site was bought with: `promoCode` and `discountCents` (what the code took off `dueCents`' gross); 0 for every existing order.
const sessionOrdersPromo = (db) => {
  if (!hasTable(db, 'resource_session_orders')) return;
  if (!hasColumn(db, 'resource_session_orders', 'promoCode')) db.exec('ALTER TABLE resource_session_orders ADD COLUMN promoCode TEXT');
  if (!hasColumn(db, 'resource_session_orders', 'discountCents')) db.exec('ALTER TABLE resource_session_orders ADD COLUMN discountCents INTEGER NOT NULL DEFAULT 0');
};

// specs/resources/session-booking-billing-address.md §5 — the billing address typed on the site's session form (JSON); NULL for every existing order.
const sessionOrdersBilling = (db) => {
  if (hasTable(db, 'resource_session_orders') && !hasColumn(db, 'resource_session_orders', 'billing')) db.exec('ALTER TABLE resource_session_orders ADD COLUMN billing TEXT');
};

// specs/resources/outside-booking-fiche-page.md rule 27 — what the operator typed on the fiche's Finance: the adjusted session price, the reduction and the ledger's frozen amount. NULL for every existing row.
const BOOKING_PRICING_COLUMNS = [['sessionAdjustCents', 'INTEGER'], ['sessionReductionPercent', 'REAL'], ['ledgerAmountCents', 'INTEGER']];
const bookingsFichePricing = (db) => {
  if (!hasTable(db, 'resource_bookings')) return;
  BOOKING_PRICING_COLUMNS.forEach(([column, type]) => {
    if (!hasColumn(db, 'resource_bookings', column)) db.exec(`ALTER TABLE resource_bookings ADD COLUMN ${column} ${type}`);
  });
};

// specs/resources/outside-booking-fiche-page.md rules 37-39 — the ledger's « Montant ajusté » is per bucket (Séance / Complément d'arrivée / Complément de fin de séance, each NULL = the engine's
// amount), the arrival complement can be deferred to the end of the session (`arrivalDeferred`) and the departure SAS stamps `departedAt`. The single `ledgerAmountCents` freeze (the whole
// document) is moved to the « Séance » bucket — every line of a visit sold before this migration is a Séance line — and emptied: the column stays in the table, unused (SQLite cannot drop it
// without a rebuild, and nothing reads it any more). Idempotent: once emptied there is nothing left to move.
const BUCKET_COLUMNS = [['ledgerSeanceCents', 'INTEGER'], ['ledgerArrivalCents', 'INTEGER'], ['ledgerEndCents', 'INTEGER'], ['arrivalDeferred', 'INTEGER NOT NULL DEFAULT 0'], ['departedAt', 'TEXT']];
const bookingsBuckets = (db) => {
  if (!hasTable(db, 'resource_bookings')) return;
  BUCKET_COLUMNS.forEach(([column, type]) => {
    if (!hasColumn(db, 'resource_bookings', column)) db.exec(`ALTER TABLE resource_bookings ADD COLUMN ${column} ${type}`);
  });
  if (hasColumn(db, 'resource_bookings', 'ledgerAmountCents')) {
    db.exec('UPDATE resource_bookings SET ledgerSeanceCents = ledgerAmountCents WHERE ledgerAmountCents IS NOT NULL AND ledgerSeanceCents IS NULL');
    db.exec('UPDATE resource_bookings SET ledgerAmountCents = NULL WHERE ledgerAmountCents IS NOT NULL');
  }
};

// specs/resources/outside-booking-client-record.md rules 14, 14b — an outside booking that still holds a « visitor » (a name and a phone, no client record) gets one.
// The client of its sale, when it is a real one (not « Passage »), comes first. The e-mail is the one of its sale; an existing client is reused by e-mail (exactly one), else by phone AND last name (exactly one), never by a name alone;
// otherwise a client is created. The booking's sale moves to that client when it is still on « Passage » and not invoiced (an issued invoice is never touched).
// Idempotent: a booking that has a client is not looked at again. The columns `clientName` / `clientPhone` stay, read by nothing.
const foldName = (value) => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
// « +33 6 12 34 56 78 » and « 06 12 34 56 78 » are the same number.
const phoneDigits = (value) => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.startsWith('33') && digits.length === 11 ? `0${digits.slice(2)}` : digits;
};

function visitorsToClients(db) {
  if (!hasColumn(db, 'resource_bookings', 'clientName') || !hasTable(db, 'clients')) return;
  const rows = db.prepare(`SELECT id, clientName, clientPhone, saleRef, billingStreet, billingPostcode, billingCity
    FROM resource_bookings WHERE reservationId IS NULL AND clientId IS NULL ORDER BY id`).all();
  if (rows.length === 0) return;
  const clientsModel = require('../sdk').coreModule('clientsModel').create(db);
  const { isValidEmailAddress } = require('../sdk').coreModule('emailAddress');
  const hasSales = hasTable(db, 'standalone_sales');
  const hasPassage = hasColumn(db, 'clients', 'isPassage');
  const notPassage = hasPassage ? 'AND COALESCE(isPassage, 0) = 0' : '';
  const ordersLanguage = hasColumn(db, 'resource_session_orders', 'bookingId');
  const everyone = db.prepare(`SELECT id, firstName, lastName, email, phone FROM read_clients WHERE 1 = 1 ${notPassage}`);
  const linkBooking = db.prepare('UPDATE resource_bookings SET clientId = ? WHERE id = ?');

  db.transaction(() => {
    for (const row of rows) {
      const saleId = /^standalone:\d+$/.test(String(row.saleRef || '')) ? Number(String(row.saleRef).split(':')[1]) : null;
      const sale = hasSales && saleId ? db.prepare('SELECT id, clientId, customerEmail, invoiceNumber FROM standalone_sales WHERE id = ?').get(saleId) : null;
      const typedEmail = String((sale && sale.customerEmail) || '').trim();
      const email = isValidEmailAddress(typedEmail) ? typedEmail : '';
      const { firstName, lastName } = namesOf({ name: row.clientName });
      const phone = phoneDigits(row.clientPhone);
      const candidates = everyone.all();

      let clientId = null;
      const saleClient = sale && sale.clientId ? db.prepare(`SELECT id FROM read_clients WHERE id = ? ${notPassage}`).get(sale.clientId) : null;
      if (saleClient) clientId = saleClient.id;
      if (!clientId && email) {
        const byEmail = candidates.filter((c) => String(c.email || '').trim().toLowerCase() === email.toLowerCase());
        if (byEmail.length === 1) clientId = byEmail[0].id;
      }
      if (!clientId && !email && phone && (lastName || firstName)) {
        const byPhone = candidates.filter((c) => phoneDigits(c.phone) === phone && (lastName
          ? foldName(c.lastName) === foldName(lastName)
          : [c.lastName, c.firstName].some((part) => foldName(part) === foldName(firstName))));
        if (byPhone.length === 1) clientId = byPhone[0].id;
      }
      if (!clientId) {
        const language = ordersLanguage ? (db.prepare('SELECT language FROM resource_session_orders WHERE bookingId = ?').get(row.id) || {}).language : null;
        const created = clientsModel.insert({
          firstName,
          lastName: firstName ? lastName : `Client séance n° ${row.id}`,
          email,
          phone: String(row.clientPhone || '').trim(),
          street: String(row.billingStreet || '').trim(),
          postalCode: String(row.billingPostcode || '').trim(),
          city: String(row.billingCity || '').trim(),
          emailLanguage: language === 'en' ? 'en' : 'fr',
        }, { source: { type: 'migration' } });
        clientId = created.id;
      }
      linkBooking.run(clientId, row.id);

      if (!sale) continue;
      const onPassage = hasPassage ? db.prepare('SELECT COALESCE(isPassage, 0) AS passage FROM read_clients WHERE id = ?').get(sale.clientId) : null;
      if ((!sale.clientId || (onPassage && onPassage.passage === 1)) && !sale.invoiceNumber) {
        db.prepare('UPDATE standalone_sales SET clientId = ?, version = version + 1 WHERE id = ? AND invoiceNumber IS NULL').run(clientId, sale.id);
        if (hasTable(db, 'standalone_sale_history')) {
          db.prepare('INSERT INTO standalone_sale_history (saleId, at, text, actor) VALUES (?, ?, ?, ?)')
            .run(sale.id, new Date().toISOString(), 'Fiche client créée à partir de la séance (ancien client sans fiche)', 'migration');
        }
      }
    }
  })();
}

// specs/emails/stay-confirmation-calendar-invitation.md rule 13 — the fact « this session's confirmation carried a calendar invitation » lives on the booking, not in the e-mail history the retention purge empties.
// Copied once from the `session-booking:booking-<id>` rows the removed « Envoyer la confirmation » logged; nothing writes it afterwards.
function bookingsInvitationSent(db) {
  if (!hasTable(db, 'resource_bookings')) return;
  if (!hasColumn(db, 'resource_bookings', 'invitationSentAt')) db.exec('ALTER TABLE resource_bookings ADD COLUMN invitationSentAt TEXT');
  if (!hasColumn(db, 'email_log', 'mailKey')) return;
  db.exec(`UPDATE resource_bookings SET invitationSentAt = (
      SELECT MAX(l.sentAt) FROM read_email_log l WHERE l.mailKey = 'session-booking:booking-' || resource_bookings.id AND l.status = 'sent'
    ) WHERE invitationSentAt IS NULL`);
}

// specs/accounting/sale-invoice-billing-address.md §5 — when the invoice reached the customer (`invoiceMailedAt`, copied from the mails sent by hand), and the end of `needs-address`:
// the bookings that waited for an address go back to `pending`, the next hourly pass invoices them (the placeholder covers what is missing).
function bookingsInvoiceMailed(db) {
  if (!hasTable(db, 'resource_bookings')) return;
  if (!hasColumn(db, 'resource_bookings', 'invoiceMailedAt')) db.exec('ALTER TABLE resource_bookings ADD COLUMN invoiceMailedAt TEXT');
  if (hasColumn(db, 'email_log', 'mailKey')) {
    db.exec(`UPDATE resource_bookings SET invoiceMailedAt = (
        SELECT MAX(l.sentAt) FROM read_email_log l WHERE l.mailKey = 'bath-invoice:' || resource_bookings.id AND l.status = 'sent'
      ) WHERE invoiceMailedAt IS NULL`);
  }
  if (hasColumn(db, 'resource_bookings', 'invoiceAutoState')) db.exec("UPDATE resource_bookings SET invoiceAutoState = 'pending' WHERE invoiceAutoState = 'needs-address'");
}

function migrationsFor(rateOf) {
  return [
    { name: 'tables_v1', up: createTables },
    { name: 'tag_evening_supplements_v1', up: tagEveningSupplements },
    { name: 'resource_bookings_v2', up: bookingsV2 },
    { name: 'resource_bookings_v3', up: (db) => bookingsV3(db, rateOf) },
    { name: 'resource_bookings_v4', up: bookingsV4 },
    { name: 'resource_bookings_v5', up: bookingsV5 },
    { name: 'resource_bookings_v6', up: bookingsV6 },
    { name: 'resource_bookings_counter_floor_v7', up: keepBookingIdsCited },
    { name: 'resource_booking_holds_v8', up: createHoldsTable },
    { name: 'resource_visit_line_marks_v9', up: createLineMarksTable },
    { name: 'next_hour_rates_v10', up: nextHourRates },
    { name: 'resource_bookings_people_v11', up: bookingsV7 },
    { name: 'resource_session_orders_v12', up: createSessionOrdersTable },
    { name: 'explicit_hourly_rates_v13', up: explicitHourlyRates },
    { name: 'resource_bookings_engine_rated_v14', up: bookingsEngineRated },
    { name: 'resource_bookings_ignition_done_v15', up: bookingsIgnitionDone },
    { name: 'resource_bookings_people_locked_v16', up: bookingsPeopleLocked },
    { name: 'resource_session_orders_language_v17', up: sessionOrdersLanguage },
    { name: 'resource_bookings_fiche_pricing_v18', up: bookingsFichePricing },
    { name: 'resource_bookings_buckets_v19', up: bookingsBuckets },
    { name: 'hourly_weekend_window_v20', up: weekendWindowMigration },
    { name: 'resource_bookings_auto_invoice_v21', up: bookingsV2 },
    { name: 'resource_bookings_client_record_v22', up: visitorsToClients },
    { name: 'resource_bookings_invitation_sent_v23', up: bookingsInvitationSent },
    { name: 'hourly_resource_push_log_v24', up: createPushLogTable },
    { name: 'resource_session_orders_promo_v25', up: sessionOrdersPromo },
    { name: 'resource_bookings_invoice_mailed_v26', up: bookingsInvoiceMailed },
    { name: 'resource_session_orders_billing_v27', up: sessionOrdersBilling },
  ];
}

module.exports = {
  migrationsFor, BOOKING_COLUMNS_V2, BOOKING_COLUMNS_V3, BOOKING_COLUMNS_V4, BOOKING_COLUMNS_V5, BOOKING_COLUMNS_V6, bookingsV2, bookingsV3, bookingsV4, bookingsV5, bookingsV6, bookingsV7, bookingsFichePricing, bookingsBuckets, weekendWindowMigration, visitorsToClients, bookingsInvitationSent, createTables, hasColumn, nextHourRates, explicitHourlyRates, tagEveningSupplements, resetHourlyColumns, countHourlySettings, hasTable, SUPPLEMENT_SUFFIX,
};
