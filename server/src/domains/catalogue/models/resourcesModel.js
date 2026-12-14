/**
 * Resources model — sole DB access for `resources`, the `resource_properties` applicability pivot and
 * the `property_resource_prices` override pivot. Encapsulates parsing, applicability, effective
 * price/freeMinutes resolution, availability, baby-bed availability, CRUD and deletion impact.
 *
 * Exports a default model bound to the production database, and a `create(db)` factory for tests.
 */

const db = require('../../../database');
const { bookingMoneyBlocker } = require('../../clients/utils/deletionGuard');
const { sentenceCase, capitalizeFirst } = require('../../emails/utils/textFormatters');
const { isBabyBedResource } = require('../utils/babyBedResource');
const { peakCotsHeld, peakResourceHeld } = require('../utils/stockPeak');

const DEFAULT_OPEN_DAYS = '[0,1,2,3,4,5,6]';
const DEFAULT_RESOURCE_HORIZON_MONTHS = 3;

function createModel(database) {
  // Hourly scheduling + time-banded grid (specs/resources/resource-hourly-scheduling.md). Guarded so minimal
  // test schemas without these columns gracefully drop them from the write.
  const HOURLY_COLUMNS = ['showsPlanningCard', 'hourlyEveningStart', 'hourlyEveningRate', 'hourlyExternalDayRate', 'hourlyExternalEveningRate'];
  const HAS_HOURLY_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return HOURLY_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  // The price of the following hours (specs/resources/hourly-extra-hour-rates.md rule 1). Its own group, guarded like the others.
  const NEXT_RATE_COLUMNS = ['hourlyNextDayRate', 'hourlyNextEveningRate', 'hourlyExternalNextDayRate', 'hourlyExternalNextEveningRate'];
  const HAS_NEXT_RATE_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return NEXT_RATE_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  // The outside customer's weekend grid (specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 1). Its own group, guarded like the others.
  const WEEKEND_COLUMNS = ['hourlyExternalWeekendDayRate', 'hourlyExternalWeekendEveningRate', 'hourlyExternalWeekendNextDayRate', 'hourlyExternalWeekendNextEveningRate'];
  const HAS_WEEKEND_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return WEEKEND_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  // The weekend of an hourly resource (specs/resources/hourly-weekend-window.md rule 1), a JSON window. Its own group, guarded like the others.
  const WEEKEND_WINDOW_COLUMNS = ['hourlyWeekendWindow'];
  const HAS_WEEKEND_WINDOW_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return WEEKEND_WINDOW_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();
  const WINDOW_FIELDS = ['startDay', 'startTime', 'endDay', 'endTime', 'holidays'];
  // The window as stored: only its five fields, in JSON; nothing sent (or something that is no window) is NULL. The plugin's validator has judged it before the save.
  const windowJsonOf = (value) => {
    let window = value;
    if (typeof window === 'string') {
      try { window = JSON.parse(window); } catch { return null; }
    }
    if (!window || typeof window !== 'object' || Array.isArray(window)) return null;
    return JSON.stringify(Object.fromEntries(WINDOW_FIELDS.filter((field) => window[field] !== undefined).map((field) => [field, window[field]])));
  };
  const windowOfRow = (value) => {
    if (typeof value !== 'string') return null;
    try { return JSON.parse(value); } catch { return null; }
  };

  // Thermal model (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.3). Guarded as its OWN
  // group rather than appended to HOURLY_COLUMNS, so a test schema carrying the hourly columns but
  // not these two keeps writing the hourly ones instead of silently dropping all of them.
  const THERMAL_COLUMNS = ['heatUpMinutes', 'heatRetentionMinutes'];
  const HAS_THERMAL_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return THERMAL_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  // specs/resources/hourly-resource-booking-notice.md rule 1 — the customer's booking notice in whole hours. Its own group, guarded like the others.
  const NOTICE_COLUMNS = ['bookingNoticeHours'];
  const HAS_NOTICE_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return NOTICE_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  // How far ahead the public may book a resource, in months (specs/gift-vouchers/gift-voucher-campaigns.md rule 51). Its own group,
  // guarded like the others.
  const HORIZON_COLUMNS = ['bookingHorizonMonths'];
  const HAS_HORIZON_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return HORIZON_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  // The most people in one session booked from the website (specs/site/site-outside-resource-booking.md rule 25); NULL = no limit set. Its own group, guarded like the others.
  const PEOPLE_COLUMNS = ['sessionMaxPeople'];
  // specs/resources/per-person-equipment.md rule 1 — the equipment per person of an hourly resource, its own group guarded like the others.
  const EQUIPMENT_COLUMNS = ['equipmentArticleRef', 'equipmentIncludedExternal'];
  const HAS_EQUIPMENT_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return EQUIPMENT_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();
  const HAS_PEOPLE_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return PEOPLE_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  // The sentence a booked resource carries into the guest emails (specs/plugins/plugins-phase-p-productisation.md
  // rule 11). Its own group, guarded like the two above.
  const SENTENCE_COLUMNS = ['emailBookedText', 'emailBookedTextEn'];
  const HAS_SENTENCE_COLUMNS = (() => {
    try {
      const cols = database.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
      return SENTENCE_COLUMNS.every((c) => cols.includes(c));
    } catch { return false; }
  })();

  function getPropertyIds(resourceId) {
    return database.prepare('SELECT propertyId FROM resource_properties WHERE resourceId = ? ORDER BY propertyId')
      .all(Number(resourceId))
      .map((row) => Number(row.propertyId));
  }

  function getPropertyPricingMap(resourceId) {
    return database.prepare('SELECT propertyId, price, freeMinutes FROM property_resource_prices WHERE resourceId = ? ORDER BY propertyId')
      .all(Number(resourceId))
      .reduce((acc, row) => {
        acc[String(row.propertyId)] = {
          price: row.price === null || row.price === undefined ? null : Number(row.price),
          freeMinutes: Math.max(0, Number(row.freeMinutes || 0)),
        };
        return acc;
      }, {});
  }

  function englishName(resourceId) {
    try {
      const { resourceKey } = require('../../emails/utils/translationCollector');
      return require('../../emails/models/translationsModel').create(database).valuesFor('en').get(resourceKey(resourceId)) || null;
    } catch { return null; }
  }

  // Empty = « same as the first hour » (specs/resources/hourly-extra-hour-rates.md rule 1); 0 is a real, free rate.
  const nextRateOf = (value) => {
    if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
    const number = typeof value === 'string' ? Number(value.trim().replace(',', '.')) : Number(value);
    return Number.isFinite(number) ? number : null;
  };

  function parseResource(resource) {
    if (!resource) return resource;
    let openDays = DEFAULT_OPEN_DAYS;
    if (resource.openDays) {
      openDays = resource.openDays;
    } else if (resource.closedDays) {
      try {
        const closed = JSON.parse(resource.closedDays || '[]');
        openDays = JSON.stringify([0, 1, 2, 3, 4, 5, 6].filter((d) => !closed.includes(d)));
      } catch {
        openDays = DEFAULT_OPEN_DAYS;
      }
    }
    return {
      ...resource,
      // The English name comes from the translation catalogue since specs/site/translation-catalogue.md §5;
      // it keeps its old name and its old meaning — `null` when there is no translation — so the devis
      // PDF, the English e-mails and the public projections read it exactly as before.
      nameEn: englishName(resource.id) || resource.nameEn || null,
      propertyIds: getPropertyIds(resource.id),
      isComplex: Boolean(resource.isComplex),
      slotDuration: Number(resource.slotDuration || 60),
      minimumUsageMinutes: Number(resource.minimumUsageMinutes || 0),
      // The length of a first session the fiche proposes: a whole number of steps, never under the minimum (utils/sessionPlacement.js).
      firstSessionMinutes: Math.max(Number(resource.slotDuration || 60), Number(resource.minimumUsageMinutes || 0)),
      openTime: resource.openTime || '08:00',
      closeTime: resource.closeTime || '22:00',
      openDays,
      turnoverMinutes: Number(resource.turnoverMinutes || 0),
      heatUpMinutes: Math.max(0, Number(resource.heatUpMinutes || 0)),
      heatRetentionMinutes: Math.max(0, Number(resource.heatRetentionMinutes || 0)),
      ...Object.fromEntries([...NEXT_RATE_COLUMNS, ...WEEKEND_COLUMNS].filter((c) => resource[c] !== undefined).map((c) => [c, nextRateOf(resource[c])])),
      ...(resource.hourlyWeekendWindow === undefined ? {} : { hourlyWeekendWindow: windowOfRow(resource.hourlyWeekendWindow) }),
      ...(resource.bookingNoticeHours === undefined ? {} : { bookingNoticeHours: Math.max(0, Math.trunc(Number(resource.bookingNoticeHours) || 0)) }),
      ...(resource.bookingHorizonMonths === undefined ? {} : { bookingHorizonMonths: Number(resource.bookingHorizonMonths) || DEFAULT_RESOURCE_HORIZON_MONTHS }),
      ...(resource.sessionMaxPeople === undefined ? {} : { sessionMaxPeople: Number(resource.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : null }),
      ...(resource.equipmentArticleRef === undefined ? {} : { equipmentArticleRef: resource.equipmentArticleRef || null, equipmentIncludedExternal: Math.max(0, Number(resource.equipmentIncludedExternal) || 0) }),
    };
  }

  function effectivePrice(resource, pricingMap, propertyId) {
    const pid = Number(propertyId);
    if (!pid) return Number(resource.price || 0);
    const override = pricingMap[String(pid)]?.price;
    if (override === undefined || override === null || Number.isNaN(Number(override))) {
      return Number(resource.price || 0);
    }
    return Number(override);
  }

  function effectiveFreeMinutes(pricingMap, propertyId) {
    const pid = Number(propertyId);
    if (!pid) return 0;
    return Math.max(0, Number(pricingMap[String(pid)]?.freeMinutes || 0));
  }

  // Adds basePrice / effective price / freeMinutes / propertyPricing / propertyPrices to a parsed resource.
  function shape(resource, propertyId) {
    const propertyPricing = getPropertyPricingMap(resource.id);
    return {
      ...resource,
      basePrice: Number(resource.price || 0),
      price: effectivePrice(resource, propertyPricing, propertyId),
      freeMinutes: effectiveFreeMinutes(propertyPricing, propertyId),
      propertyPricing,
      propertyPrices: Object.entries(propertyPricing).reduce((acc, [pid, cfg]) => {
        if (cfg.price !== null) acc[pid] = Number(cfg.price);
        return acc;
      }, {}),
    };
  }

  function isApplicable(resource, propertyId) {
    if (!propertyId) return true;
    const ids = Array.isArray(resource.propertyIds) ? resource.propertyIds.map(Number) : [];
    return ids.length === 0 || ids.includes(Number(propertyId));
  }

  function list(propertyId) {
    return database.prepare('SELECT * FROM resources ORDER BY name').all()
      .map(parseResource)
      .filter((r) => isApplicable(r, propertyId))
      .map((r) => shape(r, propertyId));
  }

  function computeAvailability(resourceId, startDate, endDate, excludeReservationId) {
    const resource = database.prepare('SELECT * FROM resources WHERE id = ?').get(resourceId);
    if (!resource) return null;
    const reserved = peakResourceHeld(database, { resourceId, startDate, endDate, excludeId: excludeReservationId });
    return { resource, reserved, available: Math.max(0, Number(resource.quantity) - Number(reserved)) };
  }

  function availability(propertyId, startDate, endDate, excludeReservationId) {
    return database.prepare('SELECT * FROM resources ORDER BY name').all()
      .map(parseResource)
      .filter((r) => isApplicable(r, propertyId))
      .map((r) => {
        const info = computeAvailability(r.id, startDate, endDate, excludeReservationId ? Number(excludeReservationId) : null);
        return {
          ...shape(r, propertyId),
          reserved: info.reserved,
          available: info.available,
          unavailable: info.available <= 0,
        };
      });
  }

  function getBabyBedAvailability(propertyId, startDate, endDate, excludeReservationId) {
    // Recognised by the shared predicate rather than by a `WHERE lower(name) = …` of its own: the
    // funnel keys on the very same answer (specs/site/translation-catalogue.md rule 22), and two places
    // spelling out what a cot is called is how they come to disagree.
    const allBabyBeds = database.prepare('SELECT * FROM resources').all().filter(isBabyBedResource);
    const propertyIdNum = propertyId != null && propertyId !== '' ? Number(propertyId) : null;
    const resources = allBabyBeds
      .map((r) => ({ ...r, scopedIds: getPropertyIds(r.id) }))
      .filter((r) => r.scopedIds.length === 0 || (propertyIdNum != null && r.scopedIds.includes(propertyIdNum)));

    const totalQuantity = resources.reduce((sum, r) => sum + Number(r.quantity || 0), 0);
    const hasGlobal = resources.some((r) => r.scopedIds.length === 0);

    const reserved = peakCotsHeld(database, { startDate, endDate, propertyId: hasGlobal ? null : propertyId, excludeId: excludeReservationId });
    return { totalQuantity, reserved, available: Math.max(0, Number(totalQuantity) - Number(reserved)) };
  }

  function findById(id) {
    const resource = database.prepare('SELECT * FROM resources WHERE id = ?').get(Number(id));
    if (!resource) return null;
    const parsed = parseResource(resource);
    const propertyPricing = getPropertyPricingMap(parsed.id);
    return {
      ...parsed,
      basePrice: Number(parsed.price || 0),
      propertyPricing,
      propertyPrices: Object.entries(propertyPricing).reduce((acc, [pid, cfg]) => {
        if (cfg.price !== null) acc[pid] = Number(cfg.price);
        return acc;
      }, {}),
    };
  }

  // A line without a price (null, blank) inherits the base price: stored as NULL, never as a copy of it.
  function normalizePricing(payload) {
    const priceOf = (raw) => (raw === null || raw === undefined || raw === '' ? null : Number(raw));
    const raw = payload.propertyPricing && typeof payload.propertyPricing === 'object'
      ? Object.entries(payload.propertyPricing).map(([pid, cfg]) => ({ propertyId: Number(pid), price: priceOf(cfg?.price), freeMinutes: Number(cfg?.freeMinutes || 0) }))
      : Object.entries(payload.propertyPrices || {}).map(([pid, rawPrice]) => ({ propertyId: Number(pid), price: priceOf(rawPrice), freeMinutes: 0 }));
    return raw
      .filter((line) => Number.isFinite(line.propertyId) && line.propertyId > 0
        && (line.price === null || (Number.isFinite(line.price) && line.price >= 0)))
      .map((line) => ({
        propertyId: Number(line.propertyId),
        price: line.price,
        freeMinutes: Math.max(0, Math.round(Number(line.freeMinutes || 0))),
      }))
      .filter((line) => line.price !== null || line.freeMinutes > 0);
  }

  function normalizePropertyIds(payload) {
    return Array.isArray(payload.propertyIds)
      ? Array.from(new Set(payload.propertyIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)))
      : [];
  }

  // `null` leaves that pivot as stored (an update that does not send it).
  function writePivots(resourceId, propertyIds, pricing) {
    if (propertyIds !== null) {
      database.prepare('DELETE FROM resource_properties WHERE resourceId = ?').run(resourceId);
      const insApp = database.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)');
      propertyIds.forEach((pid) => insApp.run(resourceId, pid));
    }
    if (pricing === null) return;
    database.prepare('DELETE FROM property_resource_prices WHERE resourceId = ?').run(resourceId);
    const insPrice = database.prepare('INSERT INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (?, ?, ?, ?)');
    pricing.forEach((line) => insPrice.run(line.propertyId, resourceId, line.price, line.freeMinutes));
  }

  function columnsFromPayload(payload) {
    return {
      name: sentenceCase(payload.name),
      // Bilingual devis PDF (specs/devis/devis-english-language.md §3 rule 7) — trimmed string,
      // empty by default. Not run through sentenceCase: operator decides EN casing.
      quantity: Number(payload.quantity) || 0,
      price: Number(payload.price) || 0,
      priceType: payload.priceType || 'per_stay',
      note: capitalizeFirst(payload.note),
      isComplex: payload.isComplex ? 1 : 0,
      slotDuration: Number(payload.slotDuration) || 60,
      minimumUsageMinutes: Number(payload.minimumUsageMinutes) || 0,
      openTime: payload.openTime || '08:00',
      closeTime: payload.closeTime || '22:00',
      openDays: typeof payload.openDays === 'string' ? payload.openDays : JSON.stringify(payload.openDays || [0, 1, 2, 3, 4, 5, 6]),
      turnoverMinutes: Number(payload.turnoverMinutes) || 0,
      showsPlanningCard: payload.showsPlanningCard ? 1 : 0,
      hourlyEveningStart: payload.hourlyEveningStart ? String(payload.hourlyEveningStart) : null,
      hourlyEveningRate: Number(payload.hourlyEveningRate) || 0,
      hourlyExternalDayRate: Number(payload.hourlyExternalDayRate) || 0,
      hourlyExternalEveningRate: Number(payload.hourlyExternalEveningRate) || 0,
      ...Object.fromEntries([...NEXT_RATE_COLUMNS, ...WEEKEND_COLUMNS].map((c) => [c, nextRateOf(payload[c])])),
      hourlyWeekendWindow: windowJsonOf(payload.hourlyWeekendWindow),
      // Negatives would invert the slot algebra (a negative warm-up would open past slots), so clamp.
      heatUpMinutes: Math.max(0, Number(payload.heatUpMinutes) || 0),
      heatRetentionMinutes: Math.max(0, Number(payload.heatRetentionMinutes) || 0),
      bookingNoticeHours: Math.min(48, Math.max(0, Math.trunc(Number(payload.bookingNoticeHours) || 0))),
      bookingHorizonMonths: Number(payload.bookingHorizonMonths) || DEFAULT_RESOURCE_HORIZON_MONTHS,
      sessionMaxPeople: Number(payload.sessionMaxPeople) > 0 ? Math.trunc(Number(payload.sessionMaxPeople)) : null,
      equipmentArticleRef: payload.priceType === 'per_hour' && typeof payload.equipmentArticleRef === 'string' && payload.equipmentArticleRef ? payload.equipmentArticleRef : null,
      equipmentIncludedExternal: payload.priceType === 'per_hour' && payload.equipmentArticleRef ? Math.max(0, Math.trunc(Number(payload.equipmentIncludedExternal) || 0)) : 0,
      emailBookedText: String(payload.emailBookedText || '').trim(),
      emailBookedTextEn: String(payload.emailBookedTextEn || '').trim(),
    };
  }

  // Column/placeholder fragments shared by insert + update, appending each optional group when present.
  const optionalSet = (has, cols) => (has ? cols.map((c) => `${c}=@${c}`).join(', ') : '');
  const HOURLY_SET = optionalSet(HAS_HOURLY_COLUMNS, HOURLY_COLUMNS);
  const NEXT_RATE_SET = optionalSet(HAS_NEXT_RATE_COLUMNS, NEXT_RATE_COLUMNS);
  const WEEKEND_SET = optionalSet(HAS_WEEKEND_COLUMNS, WEEKEND_COLUMNS);
  const WEEKEND_WINDOW_SET = optionalSet(HAS_WEEKEND_WINDOW_COLUMNS, WEEKEND_WINDOW_COLUMNS);
  const THERMAL_SET = optionalSet(HAS_THERMAL_COLUMNS, THERMAL_COLUMNS);
  const SENTENCE_SET = optionalSet(HAS_SENTENCE_COLUMNS, SENTENCE_COLUMNS);
  const NOTICE_SET = optionalSet(HAS_NOTICE_COLUMNS, NOTICE_COLUMNS);
  const HORIZON_SET = optionalSet(HAS_HORIZON_COLUMNS, HORIZON_COLUMNS);
  const PEOPLE_SET = optionalSet(HAS_PEOPLE_COLUMNS, PEOPLE_COLUMNS);
  const EQUIPMENT_SET = optionalSet(HAS_EQUIPMENT_COLUMNS, EQUIPMENT_COLUMNS);
  const OPTIONAL_COLUMNS = [
    ...(HAS_HOURLY_COLUMNS ? HOURLY_COLUMNS : []),
    ...(HAS_NEXT_RATE_COLUMNS ? NEXT_RATE_COLUMNS : []),
    ...(HAS_WEEKEND_COLUMNS ? WEEKEND_COLUMNS : []),
    ...(HAS_WEEKEND_WINDOW_COLUMNS ? WEEKEND_WINDOW_COLUMNS : []),
    ...(HAS_THERMAL_COLUMNS ? THERMAL_COLUMNS : []),
    ...(HAS_SENTENCE_COLUMNS ? SENTENCE_COLUMNS : []),
    ...(HAS_NOTICE_COLUMNS ? NOTICE_COLUMNS : []),
    ...(HAS_HORIZON_COLUMNS ? HORIZON_COLUMNS : []),
    ...(HAS_PEOPLE_COLUMNS ? PEOPLE_COLUMNS : []),
    ...(HAS_EQUIPMENT_COLUMNS ? EQUIPMENT_COLUMNS : []),
  ];
  const HOURLY_INSERT_COLS = OPTIONAL_COLUMNS.length ? `, ${OPTIONAL_COLUMNS.join(', ')}` : '';
  const HOURLY_INSERT_VALS = OPTIONAL_COLUMNS.length ? `, ${OPTIONAL_COLUMNS.map((c) => `@${c}`).join(', ')}` : '';

  function insert(payload) {
    const cols = columnsFromPayload(payload);
    const propertyIds = normalizePropertyIds(payload);
    const pricing = normalizePricing(payload);
    const tx = database.transaction(() => {
      const sql = `INSERT INTO resources (name, quantity, price, priceType, note, isComplex, slotDuration, minimumUsageMinutes, openTime, closeTime, openDays, turnoverMinutes${HOURLY_INSERT_COLS})
           VALUES (@name, @quantity, @price, @priceType, @note, @isComplex, @slotDuration, @minimumUsageMinutes, @openTime, @closeTime, @openDays, @turnoverMinutes${HOURLY_INSERT_VALS})`;
      const result = database.prepare(sql).run(cols);
      const resourceId = Number(result.lastInsertRowid);
      writePivots(resourceId, propertyIds, pricing);
      return resourceId;
    });
    return tx();
  }

  // specs/options/options-resources-ux.md rule 33 (audit R25-DB-1 sweep) — a key the save does not send keeps the stored value,
  // the logements and the per-logement prices included.
  function update(id, payload) {
    const resourceId = Number(id);
    const stored = database.prepare('SELECT * FROM resources WHERE id = ?').get(resourceId) || {};
    const cols = Object.fromEntries(Object.entries(columnsFromPayload(payload))
      .map(([column, value]) => [column, payload[column] === undefined && column in stored ? stored[column] : value]));
    const propertyIds = payload.propertyIds === undefined ? null : normalizePropertyIds(payload);
    const pricing = payload.propertyPricing === undefined && payload.propertyPrices === undefined ? null : normalizePricing(payload);
    const tx = database.transaction(() => {
      const hourlySet = [HOURLY_SET, NEXT_RATE_SET, WEEKEND_SET, WEEKEND_WINDOW_SET, THERMAL_SET, SENTENCE_SET, NOTICE_SET, HORIZON_SET, PEOPLE_SET, EQUIPMENT_SET].filter(Boolean).map((s) => `, ${s}`).join('');
      const updateSql = `UPDATE resources
           SET name=@name, quantity=@quantity, price=@price, priceType=@priceType, note=@note,
               isComplex=@isComplex, slotDuration=@slotDuration, minimumUsageMinutes=@minimumUsageMinutes,
               openTime=@openTime, closeTime=@closeTime, openDays=@openDays, turnoverMinutes=@turnoverMinutes${hourlySet},
               updatedAt=datetime('now')
           WHERE id=@id`;
      database.prepare(updateSql).run({ ...cols, id: resourceId });
      writePivots(resourceId, propertyIds, pricing);
    });
    tx();
  }

  function remove(id) {
    // FK cascade removes resource_properties, property_resource_prices, reservation_resources, bookings.
    database.prepare('DELETE FROM resources WHERE id = ?').run(Number(id));
  }

  // What a deletion would affect: reservations referencing the resource + its standalone bookings.
  function getDeleteImpact(id) {
    const resource = database.prepare('SELECT id, name FROM resources WHERE id = ?').get(Number(id));
    if (!resource) return null;
    const reservations = database.prepare(`
      SELECT r.id, r.propertyId, p.name AS propertyName, r.startDate, r.endDate, r.platform, rr.quantity
      FROM reservation_resources rr
      JOIN reservations r ON r.id = rr.reservationId
      LEFT JOIN properties p ON p.id = r.propertyId
      WHERE r.kind = 'reservation' AND rr.resourceId = ?
      ORDER BY r.startDate DESC, r.id DESC
    `).all(Number(id));
    // The external bookings belong to the `hourly-resources` plugin: its table exists only once it
    // was installed (specs/plugins/plugins-phase-3c-hourly-resources.md rule 16).
    const hasBookings = Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'resource_bookings'").get());
    const bookings = hasBookings ? database.prepare(`
      SELECT rb.id, rb.date, rb.startTime, rb.endTime, rb.propertyId, p.name AS propertyName, rb.clientName
      FROM resource_bookings rb
      LEFT JOIN properties p ON p.id = rb.propertyId
      WHERE rb.resourceId = ?
      ORDER BY rb.date DESC, rb.startTime
    `).all(Number(id)) : [];
    return {
      resource,
      reservationsCount: reservations.length,
      reservations,
      bookingsCount: bookings.length,
      bookings,
      saleBlocker: bookingMoneyBlocker(database, 'resourceId', id),
    };
  }

  return {
    parseResource,
    getPropertyIds,
    getPropertyPricingMap,
    list,
    availability,
    getBabyBedAvailability,
    findById,
    insert,
    update,
    remove,
    getDeleteImpact,
  };
}

const defaultModel = createModel(db);
defaultModel.create = createModel;

module.exports = defaultModel;
